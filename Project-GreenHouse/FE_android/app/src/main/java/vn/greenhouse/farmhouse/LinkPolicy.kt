package vn.greenhouse.farmhouse

import java.net.URI

// Which links the app opens itself. Pure (no Android classes), so it is tested on the JVM.
// Only our own page (same scheme, host and port as `home`, HTTPS only) opens in the app and ever gets
// the session cookie; other web links go to the phone's browser; anything else is refused.
object LinkPolicy {
    enum class Where { IN_APP, OUTSIDE, BLOCKED }

    fun where(url: String, home: String): Where {
        val target = parse(url) ?: return Where.BLOCKED
        val scheme = target.scheme?.lowercase() ?: return Where.BLOCKED
        if (scheme != "https" && scheme != "http") return Where.BLOCKED
        if (target.host.isNullOrEmpty()) return Where.BLOCKED
        val own = parse(home) ?: return Where.OUTSIDE
        val same = scheme == "https" &&
            own.scheme.equals("https", ignoreCase = true) &&
            target.host.equals(own.host, ignoreCase = true) &&
            port(target) == port(own)
        return if (same) Where.IN_APP else Where.OUTSIDE
    }

    fun mayCarryCookie(url: String, home: String): Boolean = where(url, home) == Where.IN_APP

    private fun parse(url: String): URI? = try {
        URI(url)
    } catch (e: java.net.URISyntaxException) {
        null // not a link at all: refused like an unknown scheme
    }

    private fun port(u: URI): Int = if (u.port != -1) u.port else if (u.scheme.equals("https", ignoreCase = true)) 443 else 80
}
