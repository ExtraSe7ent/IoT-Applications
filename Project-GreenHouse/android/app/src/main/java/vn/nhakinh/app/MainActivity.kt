package vn.nhakinh.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Màn hình duy nhất của app: mở giao diện /app/ trên server trong WebView.
 * Phần Android tự làm: cầu nối NhaKinh (bật/tắt theo dõi nền), xin quyền thông báo, nút Back, màn báo mất mạng.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val home: Uri = Uri.parse(BuildConfig.SERVER_URL + "/app/")

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#F3F6F2"))
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.addJavascriptInterface(Bridge(), "NhaKinh")
        web.webViewClient = Client()
        setContentView(web)
        if (Watch.token(this) != null) WatchService.start(this)   // đã bật theo dõi từ trước
        web.loadUrl(home.toString() + tab(intent))
    }

    // Chạm vào thông báo khi app đang mở sẵn
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (tab(intent).isNotEmpty()) web.evaluateJavascript("location.hash = '${tab(intent)}'", null)
    }

    private fun tab(i: Intent) = if (i.getBooleanExtra(EXTRA_ALERTS, false)) "#canh-bao" else ""

    override fun onPause() {
        CookieManager.getInstance().flush()   // giữ đăng nhập khi app bị tắt
        super.onPause()
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Đủ dùng cho app một màn hình")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else finish()
    }

    private inner class Client : WebViewClient() {
        // Chỉ server nhà kính được chạy trong app (nơi có cầu nối NhaKinh); link khác mở bằng trình duyệt
        override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
            if (req.url.scheme == home.scheme && req.url.authority == home.authority) return false
            startActivity(Intent(Intent.ACTION_VIEW, req.url))
            return true
        }

        // Lần mở sau thường có sẵn khung giao diện nhờ service worker; trang này chỉ hiện khi chưa kịp lưu
        override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
            if (!req.isForMainFrame) return
            val html = assets.open("offline.html").bufferedReader().use { it.readText() }.replace("{{HOME}}", home.toString())
            view.loadDataWithBaseURL(home.toString(), html, "text/html", "utf-8", null)
        }
    }

    /** Các hàm trang web gọi được qua window.NhaKinh (xem server/public/app/app.js). */
    private inner class Bridge {
        @JavascriptInterface
        fun watching(): Boolean = Watch.token(this@MainActivity) != null

        /** Nhận token CHỈ ĐỌC từ server rồi bật theo dõi nền; Android 13+ phải hỏi quyền thông báo trước. */
        @JavascriptInterface
        fun start(token: String) = runOnUiThread {
            Watch.save(this@MainActivity, token)
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            } else begin()
        }

        /** Tắt theo dõi, trả lại token để trang web báo server hủy. */
        @JavascriptInterface
        fun stop(): String? {
            val token = Watch.token(this@MainActivity)
            Watch.save(this@MainActivity, null)
            WatchService.stop(this@MainActivity)
            return token
        }
    }

    private fun begin() {
        WatchService.start(this)
        tell("on")
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) begin() else tell("denied")
    }

    private fun tell(state: String) = web.evaluateJavascript("dispatchEvent(new CustomEvent('nhakinh', { detail: '$state' }))", null)

    companion object {
        const val EXTRA_ALERTS = "alerts"
    }
}
