package com.dilarion.app.data.org

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import okhttp3.Interceptor
import java.net.URI

/**
 * Which organization the app is working in. A user has one home organization
 * and may be a guest in others (server: org_guests.py). Every authenticated
 * request carries X-Dilarion-Org with the active guest organization; home
 * sends no header. Mirrors desktop's services/orgContext.ts.
 */
object OrgContext {
    const val HEADER = "X-Dilarion-Org"
    private const val PREFS = "dilarion_org"
    private const val REFUSED = "not a member of that organization"

    @Volatile private var prefs: SharedPreferences? = null
    @Volatile private var owner: String? = null
    private val _active = MutableStateFlow<Int?>(null)
    /** The active guest organization; null means home. */
    val active: StateFlow<Int?> = _active

    fun init(context: Context) {
        prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    }

    /** Load the last organization this user picked on this device (null user = signed out). */
    @Synchronized
    fun setUser(username: String?) {
        if (username == owner) return
        owner = username
        _active.value = username?.let { u -> prefs?.getInt("active.$u", 0)?.takeIf { it > 0 } }
    }

    @Synchronized
    fun setActive(orgId: Int?) {
        if (orgId == _active.value) return
        _active.value = orgId
        val u = owner ?: return
        prefs?.edit()?.apply {
            if (orgId != null) putInt("active.$u", orgId) else remove("active.$u")
        }?.apply()
    }

    /** Adds the org header to authenticated requests; a refusal drops back to home. */
    fun interceptor(): Interceptor = Interceptor { chain ->
        val org = _active.value
        val req = chain.request()
        if (org == null || req.header("Authorization") == null || req.header(HEADER) != null) {
            return@Interceptor chain.proceed(req)
        }
        val res = chain.proceed(req.newBuilder().header(HEADER, org.toString()).build())
        if (res.code == 403) {
            val body = runCatching { res.peekBody(4096).string() }.getOrDefault("")
            if (body.contains(REFUSED)) setActive(null)
        }
        res
    }
}

/** Guest invite links: https://web-dilarion.eibstratoc.com/guest-invite/<token> or dilarion://guest-invite/<token>. */
object GuestInviteLinks {
    private val TOKEN_RE = Regex("^[A-Za-z0-9_-]{16,128}$")

    /** The invite token in [raw], or null. With [allowBareToken] a pasted token counts too. */
    fun parse(raw: String, allowBareToken: Boolean = false): String? {
        val text = raw.trim()
        if (allowBareToken && TOKEN_RE.matches(text)) return text
        val u = runCatching { URI(text) }.getOrNull() ?: return null
        val path = when (u.scheme?.lowercase()) {
            "http", "https" -> {
                val host = u.host?.lowercase() ?: return null
                if (!com.dilarion.app.utils.MeetingLinks.isDilarionWebHost(host)) return null
                u.rawPath ?: ""
            }
            "dilarion" -> if (u.isOpaque) u.rawSchemeSpecificPart ?: "" else "${u.host ?: ""}${u.rawPath ?: ""}"
            else -> return null
        }
        val parts = path.split('/').filter { it.isNotEmpty() }
        val i = parts.indexOf("guest-invite")
        val token = if (i >= 0) parts.getOrNull(i + 1) else null
        return token?.takeIf { TOKEN_RE.matches(it) }
    }
}

/** An invite link opened from outside the app waits here until the home screen shows it. */
object PendingGuestInvite {
    private val _token = MutableStateFlow<String?>(null)
    val token: StateFlow<String?> = _token

    fun offer(token: String?) { if (!token.isNullOrBlank()) _token.value = token }
    fun consume() { _token.value = null }
}
