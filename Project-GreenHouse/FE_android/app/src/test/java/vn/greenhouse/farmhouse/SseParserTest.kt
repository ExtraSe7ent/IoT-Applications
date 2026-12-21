package vn.greenhouse.farmhouse

import org.junit.Assert.assertEquals
import org.junit.Test

class SseParserTest {
    private fun parse(vararg lines: String): List<Pair<String, String>> {
        val out = mutableListOf<Pair<String, String>>()
        val p = SseParser { e, d -> out += e to d }
        lines.forEach(p::line)
        return out
    }

    @Test fun readsOneAlert() =
        assertEquals(listOf("alert" to "{\"id\":3}"), parse("id: 3", "event: alert", "data: {\"id\":3}", ""))

    @Test fun ignoresPingsAndEmptyEvents() = assertEquals(emptyList<Pair<String, String>>(), parse(": hello", "", ": ping", "", ""))

    @Test fun joinsDataLinesAndDropsCarriageReturns() =
        assertEquals(listOf("message" to "a\nb"), parse("data: a\r", "data: b\r", "\r"))

    @Test fun waitsForTheBlankLine() = assertEquals(emptyList<Pair<String, String>>(), parse("event: alert", "data: x"))
}
