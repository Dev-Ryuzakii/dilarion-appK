package com.dilarion.app.utils

import com.dilarion.app.data.org.GuestInviteLinks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GuestInviteLinksTest {
    private val tok = "AbCdEfGhIjKlMnOpQrSt_-12"

    @Test fun parsesOurInviteLinks() {
        assertEquals(tok, GuestInviteLinks.parse("https://web.dilarion.xyz/guest-invite/$tok"))
        assertEquals(tok, GuestInviteLinks.parse("https://web-dilarion.eibstratoc.com/guest-invite/$tok"))
        assertEquals(tok, GuestInviteLinks.parse(" https://dilarion.xyz/guest-invite/$tok/ "))
        assertEquals(tok, GuestInviteLinks.parse("dilarion://guest-invite/$tok"))
    }

    @Test fun rejectsOtherLinks() {
        assertNull(GuestInviteLinks.parse("https://evil.example/guest-invite/$tok"))
        assertNull(GuestInviteLinks.parse("https://web.dilarion.xyz/meet/ABC-1234"))
        assertNull(GuestInviteLinks.parse("https://web.dilarion.xyz/guest-invite/short"))
        assertNull(GuestInviteLinks.parse(tok))
    }

    @Test fun bareTokenOnlyWhenAllowed() {
        assertEquals(tok, GuestInviteLinks.parse(tok, allowBareToken = true))
        assertNull(GuestInviteLinks.parse("not a token", allowBareToken = true))
    }
}
