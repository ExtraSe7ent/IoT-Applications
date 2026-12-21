package vn.greenhouse.farmhouse

// Server-Sent Events framing (WHATWG HTML §9.2), only the part the server sends: "event:", "data:",
// "id:" and ":" comments, one event per blank line. Pure, so it is tested on the JVM.
class SseParser(private val onEvent: (event: String, data: String) -> Unit) {
    private var event = ""
    private val data = StringBuilder()

    fun line(raw: String) {
        val line = raw.removeSuffix("\r")
        when {
            line.isEmpty() -> {
                if (data.isNotEmpty()) onEvent(event.ifEmpty { "message" }, data.toString())
                event = ""
                data.setLength(0)
            }
            line.startsWith(":") -> Unit // ping
            else -> {
                val field = line.substringBefore(':')
                val value = line.substringAfter(':', "").removePrefix(" ")
                when (field) {
                    "event" -> event = value
                    "data" -> { if (data.isNotEmpty()) data.append('\n'); data.append(value) }
                }
            }
        }
    }
}
