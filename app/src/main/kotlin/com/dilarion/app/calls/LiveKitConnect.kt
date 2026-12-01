package com.dilarion.app.calls

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.util.Log
import com.dilarion.app.data.api.ApiService
import com.dilarion.app.data.model.IceServerConfig
import com.dilarion.app.data.model.LiveKitTokenResponse
import io.livekit.android.ConnectOptions
import io.livekit.android.events.DisconnectReason
import io.livekit.android.room.Room
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import livekit.org.webrtc.PeerConnection

// One place that knows how to get into a LiveKit room and stay there.
// Mirrors desktop's services/livekitConnect.ts.
//
// Why this exists: a join is two different connections. The signalling
// WebSocket comes up first, and at that moment everyone else already sees you
// in the room. The media path (ICE) comes up after. When ICE fails, the other
// side shows a tile that never gets video, and this side used to show an
// error and give up after one try.
//
// The ladder changes HOW media is routed on each attempt, so a network that
// blocks one path still gets in through another:
//   1. our ICE list (STUN + our TURN), direct UDP/TCP to the SFU allowed
//   2. LiveKit's own ICE list (its built-in TURN, when the server enables it)
//   3. our TURN only (relay) — gets through firewalls that block UDP
//   4. relay only again, over TURN/TCP or TURN/TLS when we have those
// then round again, with a fresh token each time.
//
// Note on the Android SDK: ConnectOptions.iceServers is ignored unless
// rtcConfig is also set (RTCEngine.makeRTCConfig only merges it into a
// caller-supplied rtcConfig). So "our ICE" always goes in through rtcConfig.
// The same code path also means an rtcConfig with no servers gets none at
// all, so desktop's "LiveKit's ICE, relay only" route can't be expressed
// here; route 4 is our relay restricted to TCP/TLS instead.

private const val TAG = "LiveKitConnect"

sealed interface ConnectPhase {
    val attempt: Int
    val maxAttempts: Int

    data class Connecting(override val attempt: Int, override val maxAttempts: Int, val route: String) : ConnectPhase
    data class Waiting(
        override val attempt: Int,
        override val maxAttempts: Int,
        val retryInMs: Long,
        val lastError: String,
    ) : ConnectPhase
}

/** The token endpoint answered with an HTTP error. */
class JoinHttpException(val code: Int, message: String) : Exception(message)

/** Errors that will not get better by trying again. */
fun isFatalJoinError(e: Throwable?): Boolean =
    e is JoinHttpException && (e.code == 403 || e.code == 404 || e.code == 503)

/**
 * Disconnects that mean "you're done here" — don't rejoin after these.
 * Anything else (signal drop, ICE death, server restart) is a network problem
 * and the caller should quietly rejoin.
 */
fun isFinalDisconnect(reason: DisconnectReason?): Boolean = when (reason) {
    DisconnectReason.CLIENT_INITIATED,
    DisconnectReason.DUPLICATE_IDENTITY,
    DisconnectReason.PARTICIPANT_REMOVED,
    DisconnectReason.ROOM_DELETED,
    DisconnectReason.ROOM_CLOSED -> true
    else -> false
}

/** Words for the error once every attempt failed (or a fatal one stopped it). */
fun connectFailureMessage(e: Throwable?, context: Context? = null, notSetUp: String = "Video calls aren't set up on this server yet."): String {
    if (e is JoinHttpException) when (e.code) {
        404 -> return "This call has already ended."
        403 -> return "You're not part of this call."
        503 -> return notSetUp
    }
    if (context != null && !isOnline(context)) {
        return "You're offline. We'll join as soon as your connection is back."
    }
    return "We couldn't set up the call's audio and video from this network. We're still trying — or tap Try again."
}

private data class Route(val label: String, val useOurIce: Boolean, val relayOnly: Boolean, val tcpOnly: Boolean = false)

private val ROUTES = listOf(
    Route("direct", useOurIce = true, relayOnly = false),
    Route("server relay", useOurIce = false, relayOnly = false),
    Route("relay", useOurIce = true, relayOnly = true),
    Route("relay over TCP", useOurIce = true, relayOnly = true, tcpOnly = true),
)

private val BACKOFF_MS = longArrayOf(0, 400, 900, 1500, 2500, 4000, 5000)

/** Room.connect normally fails on its own; this only catches a hang. */
private const val CONNECT_TIMEOUT_MS = 30_000L

private object IceCache {
    private const val TTL_MS = 10 * 60 * 1000L
    @Volatile private var at = 0L
    @Volatile private var servers: List<IceServerConfig>? = null

    suspend fun get(api: ApiService, bearer: String): List<IceServerConfig>? {
        servers?.let { if (System.currentTimeMillis() - at < TTL_MS) return it }
        val fresh = runCatching { api.getIceServers(bearer).takeIf { it.isSuccessful }?.body()?.iceServers }
            .getOrNull()
            ?.takeIf { it.isNotEmpty() }
        // Don't cache a miss; the next attempt asks again.
        if (fresh != null) { servers = fresh; at = System.currentTimeMillis() }
        return fresh
    }
}

data class ConnectResult(val creds: LiveKitTokenResponse, val attempts: Int, val route: String)

/**
 * Join [room], retrying across ICE routes until it works or [maxAttempts]
 * run out. A 403/404/503 from the token endpoint stops at once. Cancel the
 * calling coroutine to stop early. [onCreds] runs as soon as the first token
 * arrives (before media is up), so the caller can read kind/call_type without
 * waiting on ICE.
 */
suspend fun connectRoomWithRetry(
    context: Context,
    room: Room,
    api: ApiService,
    bearer: String,
    conferenceId: Int,
    displayName: String?,
    maxAttempts: Int = 8,
    onPhase: (ConnectPhase) -> Unit = {},
    onCreds: (LiveKitTokenResponse) -> Unit = {},
): ConnectResult {
    var lastErr: Throwable? = null
    var credsSeen = false

    for (attempt in 1..maxAttempts) {
        val route = ROUTES[(attempt - 1) % ROUTES.size]
        onPhase(ConnectPhase.Connecting(attempt, maxAttempts, route.label))
        try {
            // Token and ICE in parallel: each is one round trip to the API.
            val (creds, ours) = coroutineScope {
                val tokenJob = async { fetchToken(api, bearer, conferenceId, displayName) }
                val iceJob = async { if (route.useOurIce) IceCache.get(api, bearer) else null }
                tokenJob.await() to iceJob.await()
            }
            if (!credsSeen) { credsSeen = true; onCreds(creds) }

            val rtcConfig = buildRtcConfig(route, ours)
            withTimeout(CONNECT_TIMEOUT_MS) {
                room.connect(creds.url, creds.token, ConnectOptions(autoSubscribe = true, rtcConfig = rtcConfig))
            }
            if (attempt > 1) Log.i(TAG, "connected on attempt $attempt via ${route.label}")
            return ConnectResult(creds, attempt, route.label)
        } catch (e: Throwable) {
            // withTimeout's TimeoutCancellationException is a CancellationException
            // too; only a real cancel of the caller should stop the ladder.
            if (e is CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) {
                runCatching { room.disconnect() }
                throw e
            }
            lastErr = e
            Log.w(TAG, "attempt $attempt (${route.label}) failed: ${e.message}")
            // A half-open room (signal up, ICE down) shows a ghost tile to
            // everyone else. Leave cleanly before the next try.
            runCatching { room.disconnect() }
            if (isFatalJoinError(e)) throw e
            if (attempt < maxAttempts) {
                val wait = BACKOFF_MS[minOf(attempt, BACKOFF_MS.size - 1)]
                onPhase(ConnectPhase.Waiting(attempt, maxAttempts, wait, e.message ?: e.toString()))
                sleepUnlessNetworkReturns(context, wait)
            }
        }
    }
    throw lastErr ?: IllegalStateException("Could not connect to the call")
}

private suspend fun fetchToken(api: ApiService, bearer: String, conferenceId: Int, displayName: String?): LiveKitTokenResponse {
    val resp = api.getLiveKitToken(bearer, conferenceId, displayName)
    if (!resp.isSuccessful) throw JoinHttpException(resp.code(), "Failed to get video token (${resp.code()})")
    return resp.body() ?: throw IllegalStateException("Failed to get video token")
}

/** null = let LiveKit use the ICE servers its join response hands out. */
private fun buildRtcConfig(route: Route, ours: List<IceServerConfig>?): PeerConnection.RTCConfiguration? {
    if (!route.useOurIce || ours.isNullOrEmpty()) return null
    var servers = ours
    if (route.tcpOnly) {
        val tcp = ours.mapNotNull { s ->
            val urls = s.urls.filter { u -> u.startsWith("turns:", ignoreCase = true) || u.contains("transport=tcp", ignoreCase = true) }
            if (urls.isEmpty()) null else s.copy(urls = urls)
        }
        if (tcp.isNotEmpty()) servers = tcp
    }
    val iceServers = servers.mapNotNull { s ->
        if (s.urls.isEmpty()) return@mapNotNull null
        val b = PeerConnection.IceServer.builder(s.urls)
        if (!s.username.isNullOrBlank()) b.setUsername(s.username)
        if (!s.credential.isNullOrBlank()) b.setPassword(s.credential)
        b.createIceServer()
    }
    if (iceServers.isEmpty()) return null
    if (route.relayOnly && iceServers.none { s -> s.urls.any { it.startsWith("turn", ignoreCase = true) } }) {
        // Relay-only with no TURN server can never connect.
        return null
    }
    return PeerConnection.RTCConfiguration(iceServers).apply {
        // LiveKit requires both of these on a caller-supplied config.
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        if (route.relayOnly) iceTransportsType = PeerConnection.IceTransportsType.RELAY
    }
}

/** Sleep, but wake early when the network comes back. */
suspend fun sleepUnlessNetworkReturns(context: Context, ms: Long) {
    if (ms <= 0) return
    withTimeoutOrNull(ms) { networkReturns(context).first() }
}

fun isOnline(context: Context): Boolean = runCatching {
    context.getSystemService(ConnectivityManager::class.java)?.activeNetwork != null
}.getOrDefault(true)

/**
 * Emits each time a network becomes available after having been lost. The
 * callback fires onAvailable straight away for a network that is already up;
 * that one is skipped so "the network came back" means it really did.
 */
fun networkReturns(context: Context): Flow<Unit> = callbackFlow {
    val cm = context.getSystemService(ConnectivityManager::class.java)
    if (cm == null) { awaitClose { }; return@callbackFlow }
    var lost = cm.activeNetwork == null
    val cb = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) { lost = true }
        override fun onAvailable(network: Network) {
            if (lost) { lost = false; trySend(Unit) }
        }
    }
    val registered = runCatching { cm.registerDefaultNetworkCallback(cb) }.isSuccess
    awaitClose { if (registered) runCatching { cm.unregisterNetworkCallback(cb) } }
}
