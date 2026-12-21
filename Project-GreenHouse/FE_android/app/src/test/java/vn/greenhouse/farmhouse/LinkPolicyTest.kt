package vn.greenhouse.farmhouse

import org.junit.Assert.assertEquals
import org.junit.Test
import vn.greenhouse.farmhouse.LinkPolicy.Where

// The app is the web page in a frame: only our own page opens inside it, and only it ever gets the
// session cookie (CONTRACT §4: same origin, SameSite=Strict, Origin check on the server).
class LinkPolicyTest {
    private val home = "https://greenhouse.fish-alnitak.ts.net/"

    private fun where(url: String) = LinkPolicy.where(url, home)

    @Test
    fun ourOwnPagesStayInTheApp() {
        assertEquals(Where.IN_APP, where("https://greenhouse.fish-alnitak.ts.net/"))
        assertEquals(Where.IN_APP, where("https://greenhouse.fish-alnitak.ts.net/lich-su?x=1#top"))
        assertEquals(Where.IN_APP, where("https://GREENHOUSE.fish-alnitak.ts.net/api/readings/export?from=1&to=2"))
        assertEquals(Where.IN_APP, where("https://greenhouse.fish-alnitak.ts.net:443/"))
    }

    @Test
    fun otherSitesOpenInTheBrowser() {
        assertEquals(Where.OUTSIDE, where("https://example.org/"))
        assertEquals(Where.OUTSIDE, where("https://greenhouse.fish-alnitak.ts.net.evil.example/"))
        assertEquals(Where.OUTSIDE, where("https://evil.example/?u=https://greenhouse.fish-alnitak.ts.net/"))
    }

    @Test
    fun ourHostWithoutTlsOrOnAnotherPortIsNotOurs() {
        assertEquals(Where.OUTSIDE, where("http://greenhouse.fish-alnitak.ts.net/"))
        assertEquals(Where.OUTSIDE, where("https://greenhouse.fish-alnitak.ts.net:8443/"))
    }

    @Test
    fun otherSchemesAndBrokenLinksAreBlocked() {
        for (url in listOf(
            "javascript:alert(1)",
            "file:///sdcard/x.html",
            "intent://scan#Intent;scheme=zxing;end",
            "data:text/html,hi",
            "content://x",
            "not a url",
            "",
        )) {
            assertEquals(url, Where.BLOCKED, where(url))
        }
    }

    @Test
    fun theCookieGoesOnlyToOurOwnDownloads() {
        assertEquals(true, LinkPolicy.mayCarryCookie("https://greenhouse.fish-alnitak.ts.net/api/readings/export?from=1", home))
        assertEquals(false, LinkPolicy.mayCarryCookie("https://example.org/file.csv", home))
        assertEquals(false, LinkPolicy.mayCarryCookie("http://greenhouse.fish-alnitak.ts.net/api/readings/export", home))
    }
}
