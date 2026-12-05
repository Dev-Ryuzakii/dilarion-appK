package com.dilarion.app.utils

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeetingLinksTest {

    @Test fun parsesOurMeetingLinks() {
        assertEquals("ABC-1234", MeetingLinks.parseMeetingLink("https://web.dilarion.xyz/meet/ABC-1234"))
        assertEquals("ABC-1234", MeetingLinks.parseMeetingLink("https://web-dilarion.eibstratoc.com/meet/ABC-1234"))
        assertEquals("ABC-1234", MeetingLinks.parseMeetingLink("  https://web.dilarion.xyz/meet/ABC-1234/  "))
        assertEquals("ABC-1234", MeetingLinks.parseMeetingLink("https://dilarion.xyz/meet/ABC-1234?x=1"))
        assertEquals("ABC-1234", MeetingLinks.parseMeetingLink("dilarion://meet/ABC-1234"))
    }

    @Test fun rejectsOtherLinks() {
        assertNull(MeetingLinks.parseMeetingLink("https://evil.example/meet/ABC-1234"))
        assertNull(MeetingLinks.parseMeetingLink("https://dilarion.xyz.evil.example/meet/ABC-1234"))
        assertNull(MeetingLinks.parseMeetingLink("https://web.dilarion.xyz/meet/"))
        assertNull(MeetingLinks.parseMeetingLink("https://web.dilarion.xyz/meet/a b"))
        assertNull(MeetingLinks.parseMeetingLink("javascript:alert(1)"))
        assertNull(MeetingLinks.parseMeetingLink("ABC-1234"))
    }

    @Test fun joinInputAcceptsCodesAndLinks() {
        assertEquals("ABC-1234", MeetingLinks.parseJoinInput("ABC-1234"))
        assertEquals("ABC-1234", MeetingLinks.parseJoinInput("https://web.dilarion.xyz/meet/ABC-1234"))
        assertEquals("XYZ9", MeetingLinks.parseJoinInput("https://web.dilarion.xyz/join?code=XYZ9"))
        assertNull(MeetingLinks.parseJoinInput("https://zoom.us/j/123456"))
        assertNull(MeetingLinks.parseJoinInput("   "))
    }

    @Test fun linkForPrefersServerUrl() {
        assertEquals("https://web-dilarion.eibstratoc.com/meet/ABCD", MeetingLinks.linkFor("ABCD"))
        assertEquals("https://web-dilarion.eibstratoc.com/meet/ABCD", MeetingLinks.linkFor("ABCD", "null"))
        assertEquals("https://x.dilarion.xyz/meet/Q", MeetingLinks.linkFor("ABCD", "https://x.dilarion.xyz/meet/Q"))
    }

    @Test fun splitsLinksOutOfText() {
        val parts = MeetingLinks.splitLinks("see https://example.com/a(b), and www.test.org.")
        assertEquals(
            listOf(
                MeetingLinks.Part("see "),
                MeetingLinks.Part("https://example.com/a(b)", "https://example.com/a(b)"),
                MeetingLinks.Part(", and "),
                MeetingLinks.Part("www.test.org", "https://www.test.org"),
                MeetingLinks.Part("."),
            ),
            parts,
        )
    }

    @Test fun neverLinksDangerousSchemes() {
        for (t in listOf("javascript:alert(1)", "file:///etc/passwd", "intent://x#Intent;end", "JAVASCRIPT://x")) {
            assertTrue(MeetingLinks.splitLinks(t).all { it.href == null })
        }
        assertFalse(MeetingLinks.isSafeWebLink("javascript:alert(1)"))
        assertFalse(MeetingLinks.isSafeWebLink("file:///x"))
        assertTrue(MeetingLinks.isSafeWebLink("https://example.com:8443/x"))
    }
}
