package vn.greenhouse.farmhouse

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection

// Phone notifications while the app is closed (decided 2026-12-21). A foreground service keeps one
// Server-Sent Events stream open to GET /api/watch/stream with a Watch Token: a token that reads the
// alert log and nothing else (CONTRACT §4). After each (re)connect it fetches what it missed with
// /api/watch/alerts?after=<last id>, so nothing is lost while the network was away and nothing shows twice.
class WatchService : Service() {
    @Volatile private var running = false
    private var worker: Thread? = null
    @Volatile private var connection: HttpURLConnection? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        channels(this)
        val ongoing = Notification.Builder(this, CH_WATCH)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(getString(R.string.watch_ongoing))
            .setContentIntent(openApp(this))
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_ONGOING, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID_ONGOING, ongoing)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (token(this) == null) { stopSelf(); return START_NOT_STICKY }
        if (!running) {
            running = true
            worker = Thread(::loop, "watch").apply { start() }
        }
        return START_STICKY // Android starts it again if it had to kill it
    }

    override fun onDestroy() {
        running = false
        connection?.disconnect()
        worker?.interrupt()
        super.onDestroy()
    }

    private fun loop() {
        var waitS = 5L
        while (running) {
            val token = token(this) ?: return stopSelf()
            try {
                catchUp(token)
                listen(token) { waitS = 5 }
            } catch (e: Unauthorized) {
                stopWatching(this)
                notify(this, ID_STOPPED, CH_OK, getString(R.string.watch_stopped), getString(R.string.watch_stopped_body))
                return
            } catch (e: IOException) {
                // network or server away: try again, waiting longer each time up to a minute
            }
            try { Thread.sleep(waitS * 1000) } catch (e: InterruptedException) { return }
            waitS = minOf(waitS * 2, 60)
        }
    }

    private fun open(token: String, path: String, readTimeoutMs: Int): HttpURLConnection {
        val c = URL(BuildConfig.SERVER_URL + path).openConnection() as HttpsURLConnection
        c.connectTimeout = 15_000
        c.readTimeout = readTimeoutMs
        c.setRequestProperty("Authorization", "Bearer $token")
        c.instanceFollowRedirects = false
        if (c.responseCode == 401) { c.disconnect(); throw Unauthorized() }
        if (c.responseCode != 200) { c.disconnect(); throw IOException("HTTP ${c.responseCode}") }
        return c
    }

    private fun catchUp(token: String) {
        val prefs = prefs(this)
        val c = open(token, "api/watch/alerts?after=${prefs.getLong(K_LAST, -1).coerceAtLeast(0)}", 15_000)
        val body = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        if (prefs.getLong(K_LAST, -1) < 0) { // first start: begin from now, do not show old history
            prefs.edit().putLong(K_LAST, body.getLong("lastId")).apply()
            return
        }
        val list = body.getJSONArray("data")
        for (i in 0 until list.length()) show(list.getJSONObject(i))
    }

    // The server writes ": ping" every 15 s, so 45 s of silence means the connection is dead.
    private fun listen(token: String, onOpen: () -> Unit) {
        val c = open(token, "api/watch/stream", 45_000)
        connection = c
        onOpen()
        val parser = SseParser { event, data -> if (event == "alert") show(JSONObject(data)) }
        c.inputStream.bufferedReader().use { r ->
            while (running) parser.line(r.readLine() ?: throw IOException("stream ended"))
        }
    }

    @Synchronized private fun show(a: JSONObject) {
        val prefs = prefs(this)
        val id = a.getLong("id")
        if (id <= prefs.getLong(K_LAST, 0)) return
        val isOk = a.getString("level") == "ok"
        notify(this, (id % 100_000).toInt() + 1000, if (isOk) CH_OK else CH_ALERT, a.getString("title"), a.optString("body"))
        prefs.edit().putLong(K_LAST, id).apply()
    }

    private class Unauthorized : IOException()

    companion object {
        private const val CH_ALERT = "canh-bao"
        private const val CH_OK = "da-on"
        private const val CH_WATCH = "theo-doi"
        private const val ID_ONGOING = 1
        private const val ID_STOPPED = 2
        private const val K_TOKEN = "token"
        private const val K_LAST = "lastId"

        private fun prefs(c: Context) = c.getSharedPreferences("watch", Context.MODE_PRIVATE)
        private fun token(c: Context) = prefs(c).getString(K_TOKEN, null)
        fun isWatching(c: Context) = token(c) != null

        fun start(c: Context, token: String) {
            prefs(c).edit().putString(K_TOKEN, token).remove(K_LAST).apply()
            c.startForegroundService(Intent(c, WatchService::class.java))
        }

        /** Called after a reboot: carries on only if the user had switched notifications on. */
        fun resume(c: Context) { if (isWatching(c)) c.startForegroundService(Intent(c, WatchService::class.java)) }

        fun stopWatching(c: Context): String? {
            val token = token(c)
            prefs(c).edit().clear().apply()
            c.stopService(Intent(c, WatchService::class.java))
            return token
        }

        fun channels(c: Context) {
            val m = c.getSystemService(NotificationManager::class.java)
            m.createNotificationChannel(NotificationChannel(CH_ALERT, c.getString(R.string.ch_alert), NotificationManager.IMPORTANCE_HIGH))
            m.createNotificationChannel(NotificationChannel(CH_OK, c.getString(R.string.ch_ok), NotificationManager.IMPORTANCE_LOW))
            m.createNotificationChannel(NotificationChannel(CH_WATCH, c.getString(R.string.ch_watch), NotificationManager.IMPORTANCE_MIN))
        }

        private fun openApp(c: Context) = PendingIntent.getActivity(
            c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        private fun notify(c: Context, id: Int, channel: String, title: String, body: String) {
            val n = Notification.Builder(c, channel)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .apply { if (body.isNotEmpty()) setContentText(body).setStyle(Notification.BigTextStyle().bigText(body)) }
                .setContentIntent(openApp(c))
                .setAutoCancel(true)
                .build()
            c.getSystemService(NotificationManager::class.java).notify(id, n)
        }
    }
}
