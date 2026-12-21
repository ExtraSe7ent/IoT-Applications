package vn.nhakinh.app

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.webkit.WebView
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** Chạy mã Android thật của app trên máy tính (Robolectric), nối tới server giả ở cổng 5182. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val notes = app.getSystemService(NotificationManager::class.java)
    private val server = FakeServer()
    private var service: ServiceController<WatchService>? = null

    @Before fun up() = Watch.save(app, "dung")
    @After fun down() { service?.destroy(); server.close() }

    private fun watch() { service = Robolectric.buildService(WatchService::class.java).create().startCommand(0, 1) }
    private fun until(what: String, ms: Long = 15_000, ok: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!ok()) { assertTrue("khong thay: $what", System.currentTimeMillis() < end); Thread.sleep(10) }
    }
    private fun titles() = notes.activeNotifications.filter { it.tag != null }.map { it.notification.extras.getString(Notification.EXTRA_TITLE) }
    private fun ongoing() = notes.activeNotifications.firstOrNull { it.tag == null }?.notification?.extras?.getString(Notification.EXTRA_TITLE)

    @Test fun `bat lan dau khong hien chuyen cu, co su co thi bao, tin sau thay tin truoc`() {
        server.alert("offline", "bad", "chuyen cu")
        watch()
        until("dang theo doi") { ongoing() == "Đang theo dõi nhà kính" && server.streams.size == 1 }
        assertEquals(emptyList<String>(), titles())
        server.alert("offline", "bad", "Nhà kính mất kết nối")
        until("bao mat ket noi") { titles() == listOf("Nhà kính mất kết nối") }
        server.push(server.alerts.last())                       // gửi trùng: không hiện lại
        server.alert("offline", "ok", "Nhà kính đã kết nối lại")
        until("thay tin cu") { titles() == listOf("Nhà kính đã kết nối lại") }
        assertEquals(3L, Watch.last(app))
    }

    @Test fun `dien thoai mat mang, noi lai thi bao bu phan da lo`() {
        watch()
        until("da noi") { server.streams.size == 1 && Watch.last(app) == 0L }
        server.alerts += server.make("sensor", "bad", "Cảm biến lỗi")   // xảy ra khi điện thoại không nghe được
        server.streams.forEach { it.close() }
        until("bao bu") { titles() == listOf("Cảm biến lỗi") }
    }

    @Test fun `token het hieu luc thi ngung han va noi ro`() {
        Watch.save(app, "sai")
        watch()
        until("bao da ngung") { titles() == listOf("Đã ngừng theo dõi nhà kính") }
        assertNull(Watch.token(app))
        until("dich vu tu tat") { shadowOf(service!!.get()).isStoppedBySelf }
    }

    @Test fun `khoi dong lai may chi theo doi tiep neu da bat`() {
        val boot = Intent(Intent.ACTION_BOOT_COMPLETED)
        BootReceiver().onReceive(app, boot)
        assertEquals(WatchService::class.java.name, shadowOf(app).nextStartedService.component!!.className)
        Watch.save(app, null)
        BootReceiver().onReceive(app, boot)
        assertNull(shadowOf(app).nextStartedService)
    }

    @Test fun `man hinh mo dung trang, xin quyen roi moi theo doi, tat thi tra lai token`() {
        Watch.save(app, null)
        val act = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val web = shadowOf(act.window.decorView.findViewWithType())
        assertEquals("http://localhost:5182/app/", web.lastLoadedUrl)
        assertNull("chua bat thi khong chay nen", shadowOf(app).nextStartedService)

        val bridge = web.getJavascriptInterface("NhaKinh")
        fun call(name: String, vararg a: Any) = bridge.javaClass.methods.first { it.name == name }.apply { isAccessible = true }.invoke(bridge, *a)
        call("start", "token-moi")
        ShadowLooper.idleMainLooper()
        assertEquals(Manifest.permission.POST_NOTIFICATIONS, shadowOf(act).lastRequestedPermission.requestedPermissions.single())
        assertNull("chua duoc phep thi chua chay", shadowOf(app).nextStartedService)

        act.onRequestPermissionsResult(1, arrayOf(), intArrayOf(android.content.pm.PackageManager.PERMISSION_DENIED))
        assertTrue(web.lastEvaluatedJavascript.contains("denied"))
        act.onRequestPermissionsResult(1, arrayOf(), intArrayOf(android.content.pm.PackageManager.PERMISSION_GRANTED))
        assertTrue(web.lastEvaluatedJavascript.contains("'on'"))
        assertNotNull(shadowOf(app).nextStartedService)
        assertEquals("token-moi", call("stop"))
        assertEquals(false, call("watching"))
    }

    @Test fun `cham vao thong bao thi mo muc Canh bao`() {
        val act = Robolectric.buildActivity(MainActivity::class.java, Intent().putExtra(MainActivity.EXTRA_ALERTS, true)).setup().get()
        assertEquals("http://localhost:5182/app/#canh-bao", shadowOf(act.window.decorView.findViewWithType()).lastLoadedUrl)
    }

    private fun android.view.View.findViewWithType(): WebView {
        if (this is WebView) return this
        val g = this as android.view.ViewGroup
        return (0 until g.childCount).firstNotNullOf { i -> g.getChildAt(i).let { c -> if (c is WebView || c is android.view.ViewGroup) runCatching { c.findViewWithType() }.getOrNull() else null } }
    }
}

/** Server giả: GET /api/alerts và GET /api/stream, chỉ nhận token "dung". */
private class FakeServer {
    private val socket = ServerSocket(5182)
    val alerts = CopyOnWriteArrayList<JSONObject>()
    val streams = CopyOnWriteArrayList<Socket>()

    init { thread(isDaemon = true) { while (true) { val s = try { socket.accept() } catch (e: Exception) { break }; thread(isDaemon = true) { runCatching { serve(s) } } } } }

    private fun serve(s: Socket) {
        val req = StringBuilder()
        val r = s.inputStream.bufferedReader()
        while (true) { val l = r.readLine() ?: return; if (l.isEmpty()) break; req.append(l).append('\n') }
        val path = req.lines().first().split(' ')[1]
        val out = s.getOutputStream()
        fun head(code: String, type: String, len: Int?) = out.write("HTTP/1.1 $code\r\nContent-Type: $type\r\nConnection: close\r\n${if (len != null) "Content-Length: $len\r\n" else ""}\r\n".toByteArray())
        when {
            !req.contains("Bearer dung") -> { head("401 Unauthorized", "application/json", 2); out.write("{}".toByteArray()); s.close() }
            path == "/api/stream" -> { head("200 OK", "text/event-stream", null); out.write("retry: 3000\n\n: ping\n\n".toByteArray()); out.flush(); streams += s }
            else -> {
                val after = path.substringAfter("after=").toLong()
                val b = """{"last":${alerts.size},"rows":[${alerts.filter { it.getLong("id") > after }.joinToString(",")}]}""".toByteArray()
                head("200 OK", "application/json", b.size); out.write(b); s.close()
            }
        }
    }

    fun make(kind: String, level: String, title: String) = JSONObject(mapOf("id" to alerts.size + 1, "at" to System.currentTimeMillis(), "kind" to kind, "level" to level, "title" to title, "body" to "noi dung"))
    fun push(a: JSONObject) = streams.forEach { s -> runCatching { s.getOutputStream().run { write("event: telemetry\ndata: {}\n\nevent: alert\ndata: $a\n\n".toByteArray()); flush() } } }
    fun alert(kind: String, level: String, title: String) { val a = make(kind, level, title); alerts += a; push(a) }
    fun close() { socket.close(); streams.forEach { it.close() } }
}
