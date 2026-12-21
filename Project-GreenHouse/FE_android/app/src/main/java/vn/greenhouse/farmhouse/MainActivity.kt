package vn.greenhouse.farmhouse

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import vn.greenhouse.farmhouse.LinkPolicy.Where

// The Android app is the web app in a frame (PLAN "Mở rộng", decided 2026-12-21): it opens the public
// link and nothing else, so every change to the web reaches the app without a new APK, and the server's
// same-origin rules (cookie SameSite=Strict, Origin check, CSP) apply unchanged. The app adds only what a
// frame needs: the Back key, CSV downloads, and a screen for when the server cannot be reached.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var offline: View
    private val home = BuildConfig.SERVER_URL
    @Volatile private var pageUrl = ""

    @SuppressLint("SetJavaScriptEnabled") // the web app is React: it needs JavaScript
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        web = findViewById(R.id.web)
        offline = findViewById(R.id.offline)
        fitSystemBars(findViewById(R.id.root))

        CookieManager.getInstance().setAcceptCookie(true) // the login session
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the alerts bar remembers what was closed (sessionStorage)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.webViewClient = Client()
        web.addJavascriptInterface(PhoneBridge(), "GreenhouseApp")
        web.setDownloadListener { url, userAgent, disposition, mime, _ -> download(url, userAgent, disposition, mime) }
        findViewById<Button>(R.id.retry).setOnClickListener { retry() }
        handleBack()

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(home)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush() // keep the login when Android stops the app
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            return when (LinkPolicy.where(url, home)) {
                Where.IN_APP -> false
                Where.OUTSIDE -> {
                    openOutside(url)
                    true
                }
                Where.BLOCKED -> true
            }
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            pageUrl = url
            offline.visibility = View.GONE
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showOffline()
        }

        // The Funnel answers 502 while the server on the Mac is stopped.
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame && response.statusCode >= 500) showOffline()
        }

        // Never open the page over a certificate the phone does not trust.
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            showOffline()
        }
    }

    // window.GreenhouseApp for the web's "Bật thông báo trên điện thoại" (FE_web More page). It answers
    // only while our own page is open (LinkPolicy), and it can do nothing but switch notifications.
    private inner class PhoneBridge {
        private fun isOurs() = LinkPolicy.mayCarryCookie(pageUrl, home)

        @JavascriptInterface fun isWatching(): Boolean = isOurs() && WatchService.isWatching(applicationContext)

        @JavascriptInterface fun start(token: String) {
            if (!isOurs() || !Regex("^[A-Za-z0-9_-]{20,100}$").matches(token)) return
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
                WatchService.start(applicationContext, token)
            }
        }

        @JavascriptInterface fun stop() {
            if (!isOurs()) return
            val token = WatchService.stopWatching(applicationContext) ?: return
            Thread { // end the token on the server too; if this fails it still expires after 30 days
                try {
                    val c = URL(home + "api/watch-tokens/current").openConnection() as HttpsURLConnection
                    c.requestMethod = "DELETE"
                    c.setRequestProperty("Authorization", "Bearer $token")
                    c.connectTimeout = 10_000
                    c.responseCode
                    c.disconnect()
                } catch (e: java.io.IOException) { }
            }.start()
        }
    }

    private fun showOffline() {
        web.stopLoading()
        offline.visibility = View.VISIBLE
    }

    private fun retry() {
        offline.visibility = View.GONE
        if (web.url.isNullOrEmpty() || web.url == "about:blank") web.loadUrl(home) else web.reload()
    }

    private fun openOutside(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
        }
    }

    // "Tải CSV" on the History page: the frame does not save files by itself, so hand it to Android's
    // download manager with the login cookie, and only for our own link (LinkPolicy).
    private fun download(url: String, userAgent: String, disposition: String?, mime: String?) {
        if (!LinkPolicy.mayCarryCookie(url, home)) {
            Toast.makeText(this, R.string.download_refused, Toast.LENGTH_LONG).show()
            return
        }
        val name = URLUtil.guessFileName(url, disposition, mime)
        val request = DownloadManager.Request(Uri.parse(url))
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url).orEmpty())
            .addRequestHeader("User-Agent", userAgent)
            .setMimeType(mime)
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        getSystemService(DownloadManager::class.java).enqueue(request)
        Toast.makeText(this, getString(R.string.downloading, name), Toast.LENGTH_SHORT).show()
    }

    private fun handleBack() {
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { goBackOrLeave() }
        }
    }

    @Deprecated("Android 12 and older; Android 13+ uses the callback in handleBack()")
    override fun onBackPressed() {
        goBackOrLeave()
    }

    private fun goBackOrLeave() {
        if (offline.visibility != View.VISIBLE && web.canGoBack()) web.goBack() else finish()
    }

    // Android 15 draws the app under the status and navigation bars: keep the page out from under them
    // (and above the keyboard), and keep the bar icons light on the web's dark green.
    private fun fitSystemBars(root: View) {
        if (Build.VERSION.SDK_INT < 30) return // older Android keeps the app out of the bars itself
        window.setDecorFitsSystemWindows(false)
        root.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsets.CONSUMED
        }
        window.insetsController?.setSystemBarsAppearance(
            0,
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
        )
    }
}
