package com.dilarion.app.utils

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * Meeting links and plain-text link detection. Mirrors desktop's
 * services/linkParse.ts. Pure JVM (java.net.URI, no android.net.Uri) so unit
 * tests can load it.
 *
 * Meeting links look like https://web-dilarion.eibstratoc.com/meet/<JOIN_CODE>.
 */
object MeetingLinks {
    /** Production web app; only used when the server sent no join_url. */
    const val WEB_APP_URL = "https://web-dilarion.eibstratoc.com"
    const val BASE = "$WEB_APP_URL/meet"

    /** Dilarion's own web hosts: the eibstratoc.com deployments (production and
     * test) and the older dilarion.xyz ones. */
    fun isDilarionWebHost(host: String): Boolean {
        val h = host.lowercase()
        return h == "dilarion.xyz" || h.endsWith(".dilarion.xyz") || h == "eibstratoc.com" || h.endsWith(".eibstratoc.com")
    }

    private val CODE_RE = Regex("^[A-Za-z0-9-]{4,32}$")

    /** The server's join_url when it sent one, else a link built from the code. */
    fun linkFor(joinCode: String, serverUrl: String? = null): String =
        serverUrl?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
            ?: "$BASE/${URLEncoder.encode(joinCode, "UTF-8")}"

    /** The join code in a meeting link, or null if [url] isn't one of ours. */
    fun parseMeetingLink(url: String): String? {
        val u = runCatching { URI(url.trim()) }.getOrNull() ?: return null
        val scheme = u.scheme?.lowercase() ?: return null
        val path: String = when (scheme) {
            "http", "https" -> {
                val host = u.host?.lowercase() ?: return null
                if (!isDilarionWebHost(host)) return null
                u.rawPath ?: ""
            }
            // dilarion://meet/CODE (host "meet") or dilarion:meet/CODE (opaque).
            "dilarion" -> if (u.isOpaque) u.rawSchemeSpecificPart ?: "" else "${u.host ?: ""}${u.rawPath ?: ""}"
            else -> return null
        }
        val parts = path.split('/').filter { it.isNotEmpty() }
        val i = parts.indexOf("meet")
        val raw = if (i >= 0) parts.getOrNull(i + 1) else null
        val code = raw?.let { runCatching { URLDecoder.decode(it, "UTF-8") }.getOrNull() } ?: return null
        return code.takeIf { CODE_RE.matches(it) }
    }

    /**
     * What the user typed in a "join with code" field: a bare code, one of our
     * meeting links, or an older invite link (`…/join/CODE`, `?code=CODE`).
     */
    fun parseJoinInput(raw: String): String? {
        val text = raw.trim()
        if (text.isEmpty()) return null
        parseMeetingLink(text)?.let { return it }
        Regex("[?&]code=([A-Za-z0-9_-]+)").find(text)?.let { return it.groupValues[1] }
        if (text.contains("://")) {
            // Someone else's link (or ours, mangled) — don't guess a code out of it.
            val u = runCatching { URI(text) }.getOrNull()
            val host = u?.host?.lowercase() ?: return null
            if (!isDilarionWebHost(host)) return null
            val tail = (u.rawPath ?: "").trimEnd('/').substringAfterLast('/')
            return tail.takeIf { CODE_RE.matches(it) }
        }
        val tail = text.substringBefore('?').trimEnd('/').substringAfterLast('/')
        return tail.takeIf { it.isNotBlank() }
    }

    data class Part(val text: String, val href: String? = null)

    private val URL_RE = Regex("""\b((?:https?://|www\.)[^\s<>"'`]+)""", RegexOption.IGNORE_CASE)

    // Punctuation that ends a sentence, not the link. A ")" stays when the
    // link has its own "(" (Wikipedia-style URLs).
    private fun trimTrailing(raw: String): String {
        var s = raw
        while (s.isNotEmpty()) {
            val c = s.last()
            if (c in ".,;:!?'\"]}") { s = s.dropLast(1); continue }
            if (c == ')' && s.count { it == '(' } < s.count { it == ')' }) { s = s.dropLast(1); continue }
            break
        }
        return s
    }

    /**
     * Splits chat text into plain runs and links. Only http(s) and www. text
     * becomes a link — never javascript:, file:, intent: or anything else.
     */
    fun splitLinks(text: String): List<Part> {
        val out = mutableListOf<Part>()
        var last = 0
        for (m in URL_RE.findAll(text)) {
            val start = m.range.first
            if (start < last) continue
            val raw = trimTrailing(m.value)
            if (raw.length < 5) continue
            val href = if (raw.startsWith("www.", ignoreCase = true)) "https://$raw" else raw
            if (!isSafeWebLink(href)) continue
            if (start > last) out += Part(text.substring(last, start))
            out += Part(raw, href)
            last = start + raw.length
        }
        if (last < text.length) out += Part(text.substring(last))
        return out
    }

    private val SAFE_RE = Regex("""^https?://[^\s/?#@]+[^\s]*$""", RegexOption.IGNORE_CASE)

    /** True only for http(s) URLs with a host. */
    fun isSafeWebLink(href: String): Boolean = SAFE_RE.matches(href.trim())
}

/**
 * A meeting link opened from outside the app (browser, another app) waits
 * here until the user is signed in and the nav graph can take them to the
 * lobby. MainActivity writes it; AppNavigation consumes it.
 */
object PendingMeetingLink {
    private val _joinCode = MutableStateFlow<String?>(null)
    val joinCode: StateFlow<String?> = _joinCode

    fun offer(code: String?) { if (!code.isNullOrBlank()) _joinCode.value = code }
    fun consume() { _joinCode.value = null }
}
