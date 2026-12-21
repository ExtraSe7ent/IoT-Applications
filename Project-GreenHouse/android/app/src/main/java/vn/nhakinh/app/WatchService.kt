package vn.nhakinh.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** Token chỉ đọc và mã cảnh báo cuối đã hiện. Nằm trong vùng riêng của app, app khác không đọc được. */
object Watch {
    private fun prefs(c: Context) = c.getSharedPreferences("watch", Context.MODE_PRIVATE)
    fun token(c: Context): String? = prefs(c).getString("token", null)
    fun save(c: Context, token: String?) = prefs(c).edit().putString("token", token).remove("last").apply()
    fun last(c: Context): Long = prefs(c).getLong("last", -1)
    fun setLast(c: Context, id: Long) = prefs(c).edit().putLong("last", id).apply()
}

/**
 * Theo dõi nền: giữ một kết nối SSE tới server (GET /api/stream) và hiện thông báo khi có sự kiện 'alert'.
 * Server quyết định KHI NÀO báo (server/src/alerts.js); ở đây chỉ nhận, không bỏ sót, không hiện trùng.
 * Android chỉ cho chạy nền lâu dài nếu có một thông báo thường trực (foreground service).
 */
class WatchService : Service() {
    private class Unauthorized : IOException()

    @Volatile private var running = false
    @Volatile private var stream: HttpURLConnection? = null
    private var worker: Thread? = null
    private val notes by lazy { getSystemService(NotificationManager::class.java) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        channels()
        val n = ongoing("Đang kết nối máy chủ")
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID_ONGOING, n)
        if (!running) {
            running = true
            worker = thread(name = "theo-doi") { loop() }
        } else status("Đang theo dõi nhà kính")
        return START_STICKY   // Android tắt vì thiếu bộ nhớ thì tự mở lại
    }

    override fun onDestroy() {
        running = false
        worker?.interrupt()
        val s = stream
        thread { s?.disconnect() }   // đóng TLS là thao tác mạng, không được làm trên luồng giao diện
        super.onDestroy()
    }

    private fun loop() {
        var wait = 5L
        while (running) {
            try {
                listen { wait = 5 }
            } catch (e: Unauthorized) {
                Watch.save(this, null)
                show("login", "bad", "Đã ngừng theo dõi nhà kính", "Cần mở app và bật lại thông báo.", System.currentTimeMillis())
                stopSelf()
                return
            } catch (e: IOException) {
                Log.i(TAG, "mat ket noi: ${e.message}")
            }
            if (!running) return
            status("Không kết nối được máy chủ, đang thử lại")
            try { Thread.sleep(wait * 1000) } catch (e: InterruptedException) { return }
            wait = minOf(wait * 2, 60)
        }
    }

    private fun open(path: String): HttpURLConnection {
        val c = URL(BuildConfig.SERVER_URL + path).openConnection() as HttpURLConnection
        c.setRequestProperty("Authorization", "Bearer " + (Watch.token(this) ?: throw Unauthorized()))
        c.setRequestProperty("Accept-Encoding", "identity")
        c.connectTimeout = 15_000
        c.readTimeout = 45_000   // server gửi ping mỗi 15 giây; im lâu hơn nghĩa là kết nối đã chết
        val code = try { c.responseCode } catch (e: IOException) { c.disconnect(); throw e }
        if (code == 401) { c.disconnect(); throw Unauthorized() }
        if (code != 200) { c.disconnect(); throw IOException("HTTP $code") }
        return c
    }

    private fun listen(connected: () -> Unit) {
        val c = open("/api/stream")
        stream = c
        try {
            missed()   // hỏi SAU khi luồng đã mở, nên không có khoảng hở giữa hai bước
            connected()
            status("Đang theo dõi nhà kính")
            var event = ""
            c.inputStream.bufferedReader().use { r ->
                while (running) {
                    val line = r.readLine() ?: return
                    when {
                        line.startsWith("event: ") -> event = line.substring(7)
                        line.startsWith("data: ") && event == "alert" -> receive(JSONObject(line.substring(6)))
                    }
                }
            }
        } finally {
            c.disconnect()
        }
    }

    /** Cảnh báo phát ra trong lúc điện thoại mất mạng. Lần bật đầu tiên chỉ ghi mốc, không hiện chuyện cũ. */
    private fun missed() {
        val last = Watch.last(this)
        val c = open("/api/alerts?after=${maxOf(last, 0)}")
        val o = try { JSONObject(c.inputStream.bufferedReader().use { it.readText() }) } finally { c.disconnect() }
        if (last < 0) return Watch.setLast(this, o.getLong("last"))
        val rows = o.getJSONArray("rows")
        for (i in 0 until rows.length()) receive(rows.getJSONObject(i))
    }

    private fun receive(a: JSONObject) {
        val id = a.getLong("id")
        if (id <= Watch.last(this)) return
        Watch.setLast(this, id)
        show(a.getString("kind"), a.getString("level"), a.getString("title"), a.getString("body"), a.getLong("at"))
    }

    // ---------------------------------------------------------------- thông báo
    private fun channels() {
        notes.createNotificationChannel(NotificationChannel(CH_ALERT, "Cảnh báo", NotificationManager.IMPORTANCE_HIGH))
        notes.createNotificationChannel(NotificationChannel(CH_OK, "Đã bình thường trở lại", NotificationManager.IMPORTANCE_LOW))
        notes.createNotificationChannel(NotificationChannel(CH_ONGOING, "Đang theo dõi", NotificationManager.IMPORTANCE_LOW))
    }

    private fun builder(channel: String, title: String): Notification.Builder {
        val i = Intent(this, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALERTS, channel != CH_ONGOING)
        val tap = PendingIntent.getActivity(this, if (channel == CH_ONGOING) 0 else 1, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_note).setColor(getColor(R.color.green)).setContentTitle(title).setContentIntent(tap)
    }

    private fun ongoing(text: String): Notification {
        val b = builder(CH_ONGOING, text).setOngoing(true).setShowWhen(false)
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        return b.build()
    }

    private fun status(text: String) { if (running) notes.notify(ID_ONGOING, ongoing(text)) }

    // Cùng loại thì thay thông báo cũ: "mất kết nối" đổi thành "đã kết nối lại" thay vì chồng hai cái
    private fun show(kind: String, level: String, title: String, body: String, at: Long) {
        Log.i(TAG, "thong bao [$kind/$level] $title")
        notes.notify(kind, ID_ALERT, builder(if (level == "ok") CH_OK else CH_ALERT, title).setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body)).setWhen(at).setShowWhen(true).setAutoCancel(true).build())
    }

    companion object {
        private const val TAG = "NhaKinh"
        private const val ID_ONGOING = 1
        private const val ID_ALERT = 2
        private const val CH_ALERT = "canh-bao"
        private const val CH_OK = "da-on"
        private const val CH_ONGOING = "theo-doi"

        fun start(c: Context) { c.startForegroundService(Intent(c, WatchService::class.java)) }
        fun stop(c: Context) { c.stopService(Intent(c, WatchService::class.java)) }
    }
}

/** Khởi động lại điện thoại: tiếp tục theo dõi nếu trước đó đã bật. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action == Intent.ACTION_BOOT_COMPLETED && Watch.token(c) != null) WatchService.start(c)
    }
}
