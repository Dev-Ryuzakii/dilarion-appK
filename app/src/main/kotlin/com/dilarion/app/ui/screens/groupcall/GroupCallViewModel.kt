package com.dilarion.app.ui.screens.groupcall

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dilarion.app.calls.ConnectPhase
import com.dilarion.app.calls.connectFailureMessage
import com.dilarion.app.calls.connectRoomWithRetry
import com.dilarion.app.calls.isFatalJoinError
import com.dilarion.app.calls.isFinalDisconnect
import com.dilarion.app.calls.notifyConferenceLeft
import com.dilarion.app.calls.sleepUnlessNetworkReturns
import com.dilarion.app.data.api.ApiService
import com.dilarion.app.data.model.GroupCallStartRequest
import com.dilarion.app.security.SessionManager
import com.dilarion.app.services.PresenceService
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.events.RoomEvent
import io.livekit.android.room.Room
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.track.RemoteTrackPublication
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.yield
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject
import com.dilarion.app.utils.toUserMessage

data class GroupCallTile(
    val identity: String,
    val displayName: String,
    val isLocal: Boolean,
    val isSpeaking: Boolean = false,
    val micOn: Boolean,
    val camOn: Boolean,
    val videoTrack: VideoTrack?,
)

enum class GroupCallStatus { CONNECTING, RINGING, ACTIVE, ENDED }

data class GroupCallUiState(
    val status: GroupCallStatus = GroupCallStatus.CONNECTING,
    val endReason: String? = null,
    val tiles: List<GroupCallTile> = emptyList(),
    val micOn: Boolean = true,
    val camOn: Boolean = false,
    val startedAtMs: Long? = null,
    val notice: String? = null,
    /** Joining again after the room dropped ("Reconnecting…"). */
    val reconnecting: Boolean = false,
    /** Where the join ladder is, for "Trying another route (n of 8)". */
    val joinPhase: ConnectPhase? = null,
    /** Every route failed; shown with Try again when [retryable]. */
    val joinError: String? = null,
    val retryable: Boolean = false,
)

/**
 * WhatsApp-style group call — deliberately NOT the meeting gallery: no
 * waiting room, recording, breakouts, whiteboard or meeting chat. Just the
 * group's members, their faces or avatars, and mute / camera / end. Runs on
 * the LiveKit conference room the server stands up for the group.
 */
@HiltViewModel
class GroupCallViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val apiService: ApiService,
    private val sessionManager: SessionManager,
    private val presenceService: PresenceService,
) : ViewModel() {

    private val _uiState = MutableStateFlow(GroupCallUiState())
    val uiState: StateFlow<GroupCallUiState> = _uiState

    var room: Room? = null
        private set

    private var conferenceId: Int = 0
    private var started = false
    private var cameraChangeInProgress = false
    private var everHadOthers = false
    private var noAnswerJob: Job? = null
    private var bearer: String = ""
    /** The running join ladder, if any. A new join cancels the old one. */
    private var joinJob: Job? = null
    private var autoRetryJob: Job? = null
    /** Fully joined. Only then does a Disconnected event mean "rejoin". */
    private var inRoom = false
    /** A join or rejoin is in flight: an empty room is not "everyone left". */
    private var joining = false
    private var everJoined = false
    /** Left the call. Later LiveKit track events must not put their tile back. */
    private val departed = mutableSetOf<String>()

    init {
        viewModelScope.launch {
            presenceService.events.collect { event ->
                if (event.type != "conference_participant_left") return@collect
                val data = event.data ?: return@collect
                val confId = data.get("conference_id")?.takeIf { !it.isJsonNull }?.asInt ?: return@collect
                if (confId != conferenceId) return@collect
                val who = data.get("username")?.takeIf { !it.isJsonNull }?.asString ?: return@collect
                // Still in the room: the leave was the upgrade screen disposing,
                // not a hangup. Hiding them here is how two phones lost the
                // other faces and kept only their own tile.
                val stillThere = room?.remoteParticipants?.values?.any { participantKey(it) == who } == true
                if (stillThere) return@collect
                departed.add(who)
                removeTile(who)
                reconcileTiles()
                othersChanged()
            }
        }
    }

    companion object {
        private const val NO_ANSWER_MS = 60_000L
        private const val AUTO_RETRY_MS = 8_000L
    }

    /** conferenceId < 0 means "start a new call to this group" (caller side). */
    fun start(existingConferenceId: Int, groupId: Int, callType: String) {
        if (started) return
        started = true
        _uiState.value = _uiState.value.copy(camOn = callType == "video")
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch finish("Not signed in")
            val bearer = "Bearer $token"
            conferenceId = if (existingConferenceId > 0) existingConferenceId else {
                val resp = runCatching { apiService.startGroupCall(bearer, groupId, GroupCallStartRequest(callType)) }.getOrNull()
                val body = resp?.body()
                if (resp == null || !resp.isSuccessful || body == null) return@launch finish("Couldn't start the call")
                if (body.notRung > 0) {
                    _uiState.value = _uiState.value.copy(notice = "Call is full — ${body.notRung} member(s) couldn't be rung")
                }
                body.conferenceId
            }
            this@GroupCallViewModel.bearer = bearer
            joinRoom(rejoin = false)
        }
    }

    /** "Try again" after the ladder ran out, and the 8 s / network-back auto retry. */
    fun retryJoin() {
        if (conferenceId <= 0 || _uiState.value.status == GroupCallStatus.ENDED) return
        joinRoom(rejoin = everJoined)
    }

    private fun scheduleAutoRetry() {
        autoRetryJob?.cancel()
        autoRetryJob = viewModelScope.launch {
            sleepUnlessNetworkReturns(context, AUTO_RETRY_MS)
            if (_uiState.value.retryable) retryJoin()
        }
    }

    private fun createRoom(): Room {
        // dynacast pauses a camera nobody's renderer has measured yet.
        // On a phone that meant two of the three people only ever saw
        // their own tile.
        val r = LiveKit.create(context, RoomOptions(adaptiveStream = false, dynacast = false), LiveKitOverrides())
        viewModelScope.launch {
            r.events.events.collect { event ->
                if (room !== r) return@collect
                when (event) {
                    is RoomEvent.TrackPublished -> {
                        val pub = event.publication
                        if (pub is RemoteTrackPublication && pub.source == Track.Source.CAMERA) {
                            pub.setSubscribed(true)
                        }
                        syncFromRoom()
                    }
                    is RoomEvent.ParticipantConnected -> {
                        departed.remove(participantKey(event.participant))
                        subscribeCameras()
                        syncFromRoom()
                    }
                    is RoomEvent.ParticipantDisconnected -> {
                        val key = participantKey(event.participant)
                        if (key.isNotBlank()) departed.add(key)
                        syncFromRoom()
                    }
                    is RoomEvent.TrackSubscribed,
                    is RoomEvent.TrackUnsubscribed,
                    is RoomEvent.TrackMuted,
                    is RoomEvent.TrackUnmuted,
                    is RoomEvent.TrackUnpublished -> syncFromRoom()
                    is RoomEvent.ActiveSpeakersChanged -> {
                        val ids = event.speakers.mapNotNull { it.identity?.value }.toSet()
                        _uiState.value = _uiState.value.copy(tiles = _uiState.value.tiles.map { it.copy(isSpeaking = ids.contains(it.identity)) })
                    }
                    // LiveKit is repairing the media path in place (ICE restart).
                    is RoomEvent.Reconnecting -> if (inRoom) _uiState.value = _uiState.value.copy(reconnecting = true)
                    is RoomEvent.Reconnected -> if (inRoom) _uiState.value = _uiState.value.copy(reconnecting = false)
                    // LiveKit gave up repairing it. Not a hangup — ending here
                    // closed the call for everyone else when a video track
                    // renegotiated. Join again with a fresh token and the next
                    // ICE route. Before the join finished, a drop is the
                    // ladder's business.
                    is RoomEvent.Disconnected -> if (inRoom && _uiState.value.status != GroupCallStatus.ENDED) {
                        inRoom = false
                        if (!isFinalDisconnect(event.reason)) joinRoom(rejoin = true)
                    }
                    else -> {}
                }
            }
        }
        return r
    }

    /**
     * Join (or rejoin) the LiveKit room through the retry ladder. Each call
     * starts from a fresh Room: one that dropped mid-call can hold stale peer
     * connections.
     */
    private fun joinRoom(rejoin: Boolean) {
        joinJob?.cancel()
        autoRetryJob?.cancel()
        aloneJob?.cancel()
        inRoom = false
        joining = true
        room?.let { old -> runCatching { old.disconnect() }; runCatching { old.release() } }
        room = null
        _uiState.value = _uiState.value.copy(
            status = if (_uiState.value.status == GroupCallStatus.ENDED) GroupCallStatus.ENDED else GroupCallStatus.CONNECTING,
            reconnecting = rejoin,
            joinPhase = null,
            joinError = null,
            retryable = false,
            tiles = emptyList(),
        )
        joinJob = viewModelScope.launch {
            val r = createRoom()
            room = r
            // Start listening before connect, or the tracks that subscribe
            // during connect are missed and those faces never appear.
            yield()
            try {
                val me = sessionManager.username.first()
                connectRoomWithRetry(
                    context = context,
                    room = r,
                    api = apiService,
                    bearer = bearer,
                    conferenceId = conferenceId,
                    displayName = me,
                    onPhase = { phase -> if (room === r) _uiState.value = _uiState.value.copy(joinPhase = phase) },
                )
                if (room !== r) return@launch
                inRoom = true
                joining = false
                everJoined = true
                _uiState.value = _uiState.value.copy(reconnecting = false, joinPhase = null)
                com.dilarion.app.services.BackgroundConnectionService.setCallActive(context, "group", true)
                runCatching { r.localParticipant.setMicrophoneEnabled(_uiState.value.micOn) }
                if (_uiState.value.camOn) runCatching { r.localParticipant.setCameraEnabled(true) }
                _uiState.value = _uiState.value.copy(camOn = r.localParticipant.isCameraEnabled)
                subscribeCameras()
                syncFromRoom()
                if (r.remoteParticipants.isEmpty() && !everHadOthers) {
                    _uiState.value = _uiState.value.copy(status = GroupCallStatus.RINGING)
                    if (noAnswerJob?.isActive != true) {
                        noAnswerJob = viewModelScope.launch {
                            delay(NO_ANSWER_MS)
                            if (!everHadOthers) finish("No answer")
                        }
                    }
                }
                // Tracks often arrive a beat after connect. Read the room again
                // so a face that subscribed during that beat is still drawn.
                delay(500)
                if (room !== r) return@launch
                subscribeCameras()
                syncFromRoom()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                if (room !== r) return@launch
                joining = false
                // A 403 from the room token is not a signed-out session.
                // Saying it was sent people to sign in again.
                val retryable = !isFatalJoinError(e)
                _uiState.value = _uiState.value.copy(
                    reconnecting = false,
                    joinPhase = null,
                    joinError = connectFailureMessage(e, context, notSetUp = "Group calls are not set up on this server yet."),
                    retryable = retryable,
                )
                if (retryable) scheduleAutoRetry()
            }
        }
    }

    /** Room membership is the list of tiles. Events only nudge this. */
    private fun syncFromRoom() {
        val r = room ?: return
        val remotes = r.remoteParticipants.values.toList()
        remotes.forEach { departed.remove(participantKey(it)) }
        upsertTile(r.localParticipant, true)
        remotes.forEach { upsertTile(it, false) }
        othersChanged()
    }

    private fun subscribeCameras() {
        val r = room ?: return
        r.remoteParticipants.values.forEach { p ->
            p.videoTrackPublications.forEach { (pub, _) ->
                if (pub.source == Track.Source.CAMERA && pub is RemoteTrackPublication) {
                    pub.setSubscribed(true)
                }
            }
        }
    }

    private var aloneJob: Job? = null

    private fun othersChanged() {
        val others = room?.remoteParticipants?.size ?: 0
        if (others > 0) {
            aloneJob?.cancel()
            everHadOthers = true
            noAnswerJob?.cancel()
            _uiState.value = _uiState.value.copy(
                status = GroupCallStatus.ACTIVE,
                startedAtMs = _uiState.value.startedAtMs ?: System.currentTimeMillis(),
            )
        } else if (everHadOthers && !joining) {
            // A video publish can drop the other person for a moment. Wait
            // before deciding the call is over.
            aloneJob?.cancel()
            aloneJob = viewModelScope.launch {
                delay(8000)
                if (!joining && (room?.remoteParticipants?.size ?: 0) == 0) finish("Call ended")
            }
        }
    }

    private fun participantKey(p: Participant): String {
        p.identity?.value?.takeIf { it.isNotBlank() }?.let { return it }
        return p.sid.value.takeIf { it.isNotBlank() }?.let { "sid:$it" } ?: ""
    }

    /** Camera, not screen share. The first publication is often the wrong one. */
    private fun cameraTrack(p: Participant): VideoTrack? {
        val pubs = p.videoTrackPublications
        return pubs.firstOrNull { it.first.source == Track.Source.CAMERA }?.second as? VideoTrack
    }

    private fun tileFrom(p: Participant, isLocal: Boolean): GroupCallTile {
        val videoTrack = cameraTrack(p)
        val identity = participantKey(p)
        return GroupCallTile(
            identity = identity,
            displayName = p.name?.takeIf { it.isNotBlank() } ?: identity,
            isLocal = isLocal,
            micOn = p.isMicrophoneEnabled,
            camOn = p.isCameraEnabled,
            videoTrack = videoTrack,
        )
    }

    private fun upsertTile(p: Participant, isLocal: Boolean) {
        val tile = tileFrom(p, isLocal)
        if (tile.identity.isBlank() || tile.identity in departed) return
        val prevSpeaking = _uiState.value.tiles.find { it.identity == tile.identity }?.isSpeaking ?: false
        val others = _uiState.value.tiles.filterNot { it.identity == tile.identity }
        _uiState.value = _uiState.value.copy(
            // Keep "you" first so the grid order is stable.
            tiles = (others + tile.copy(isSpeaking = prevSpeaking)).sortedBy { if (it.isLocal) 0 else 1 },
        )
        reconcileTiles()
    }

    /** Drop anyone no longer in the room, even if the disconnect event had no identity. */
    private fun reconcileTiles() {
        val r = room ?: return
        val live = buildSet {
            participantKey(r.localParticipant).takeIf { it.isNotBlank() }?.let { add(it) }
            r.remoteParticipants.values.forEach { p ->
                participantKey(p).takeIf { it.isNotBlank() }?.let { add(it) }
            }
        }
        if (live.isEmpty()) return
        val current = _uiState.value.tiles
        val next = current.filter { it.identity in live }
        if (next.size != current.size) {
            _uiState.value = _uiState.value.copy(tiles = next)
        }
    }

    private fun refresh(p: Participant) {
        upsertTile(p, p.identity == room?.localParticipant?.identity)
    }

    private fun removeTile(identity: String) {
        _uiState.value = _uiState.value.copy(tiles = _uiState.value.tiles.filterNot { it.identity == identity })
    }

    fun toggleMic() {
        val r = room ?: return
        val next = !_uiState.value.micOn
        viewModelScope.launch {
            runCatching { r.localParticipant.setMicrophoneEnabled(next) }
            _uiState.value = _uiState.value.copy(micOn = next)
            upsertTile(r.localParticipant, true)
        }
    }

    fun toggleCam() {
        val r = room ?: return
        if (cameraChangeInProgress) return
        val next = !_uiState.value.camOn
        cameraChangeInProgress = true
        viewModelScope.launch {
            runCatching { r.localParticipant.setCameraEnabled(next) }
                .onFailure { error ->
                    _uiState.value = _uiState.value.copy(notice = error.toUserMessage("Could not change the camera. Please try again."))
                }
            if (room === r) {
                _uiState.value = _uiState.value.copy(camOn = r.localParticipant.isCameraEnabled)
                upsertTile(r.localParticipant, true)
            }
            cameraChangeInProgress = false
        }
    }

    fun clearNotice() { _uiState.value = _uiState.value.copy(notice = null) }

    /** Hang up (reason null) or end for a reason shown briefly before closing. */
    fun finish(reason: String? = null) {
        if (_uiState.value.status == GroupCallStatus.ENDED) return
        noAnswerJob?.cancel()
        joinJob?.cancel()
        autoRetryJob?.cancel()
        inRoom = false
        room?.disconnect()
        room?.release()
        room = null
        com.dilarion.app.services.BackgroundConnectionService.setCallActive(context, "group", false)
        val confId = conferenceId
        if (confId > 0) notifyConferenceLeft(sessionManager, apiService, confId)
        _uiState.value = _uiState.value.copy(status = GroupCallStatus.ENDED, endReason = reason)
    }

    override fun onCleared() {
        super.onCleared()
        if (_uiState.value.status != GroupCallStatus.ENDED) finish(null)
    }
}
