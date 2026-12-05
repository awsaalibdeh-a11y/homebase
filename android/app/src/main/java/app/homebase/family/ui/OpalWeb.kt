package app.homebase.family.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import app.homebase.family.BuildConfig
import app.homebase.family.HomebaseService
import app.homebase.family.hb
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * Opal 8: the app shows the same Opal as the website (so every new feature arrives here the moment it ships, no reinstall),
 * while the phone keeps doing what only a real app can: location in the background, screen time, SOS alerts and locks.
 * The page and the app share one sign-in through the OpalAndroid bridge.
 */
private class Holder { var cb: ValueCallback<Array<Uri>>? = null; var web: WebView? = null }

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun OpalWebScreen(nav: Nav) {
    val ctx = LocalContext.current
    val h = remember { Holder() }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> h.cb?.onReceiveValue(uris.toTypedArray()); h.cb = null }
    val server = ctx.hb.store.server
    BackHandler(enabled = true) {
        val w = h.web ?: return@BackHandler
        w.evaluateJavascript("window.opalBack ? opalBack() : false") { r -> if (r != "true") (ctx as? android.app.Activity)?.moveTaskToBack(true) }
    }
    AndroidView(modifier = Modifier.fillMaxSize().background(Color(0xFFE9E6E1)).systemBarsPadding(), factory = { c ->
        WebView(c).apply {
            h.web = this
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)
            settings.mediaPlaybackRequiresUserGesture = false
            settings.userAgentString = settings.userAgentString + " OpalAndroid/" + BuildConfig.VERSION_CODE
            addJavascriptInterface(Bridge(c, nav), "OpalAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) { callback.invoke(origin, true, false) }
                override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    h.cb?.onReceiveValue(null); h.cb = cb
                    runCatching { picker.launch("image/*") }.onFailure { h.cb = null; cb.onReceiveValue(null) }
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    val u = req.url
                    if (u.host == Uri.parse(server).host && !u.path.orEmpty().startsWith("/download")) return false
                    runCatching { c.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }   // maps, directions, downloads: the phone's own apps
                    return true
                }
            }
            setDownloadListener { url, _, _, _, _ -> runCatching { c.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
            loadUrl("$server/app")
        }
    })
}

/** What the page can ask the phone for. Every method runs off the UI thread, so anything that touches the screen posts to it. */
private class Bridge(val ctx: Context, val nav: Nav) {
    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface fun token(): String = ctx.hb.store.token
    @JavascriptInterface fun version(): Int = BuildConfig.VERSION_CODE

    /** The page signed in (or out): the phone uses the same account for location, screen time and alerts. */
    @JavascriptInterface fun saveToken(t: String) {
        val s = ctx.hb.store
        if (t.isBlank()) {
            if (s.token.isNotEmpty()) { s.token = ""; s.myId = 0; runCatching { ctx.stopService(Intent(ctx, HomebaseService::class.java)) } }
            return
        }
        if (t == s.token && s.myId != 0) return
        ctx.hb.scope.launch {
            val me = withContext(Dispatchers.IO) {
                runCatching {
                    val r = OkHttpClient().newCall(Request.Builder().url(s.server + "/api/me").header("Authorization", "Bearer $t").build()).execute()
                    if (r.isSuccessful) JSONObject(r.body?.string() ?: "{}") else null
                }.getOrNull()
            } ?: return@launch
            val m = me.optJSONObject("me") ?: return@launch
            s.token = t; s.myId = m.optInt("id"); s.role = m.optString("role"); s.myName = m.optString("name")
            s.familyName = me.optJSONObject("family")?.optString("name") ?: ""; s.cursor = -1; s.tourDone = true
            main.post { if (!s.onboarded) nav.reset(Screen.Permissions) else startHomebase(ctx) }
        }
    }

    /** The phone's own settings: permissions, screen time on this phone, battery. */
    @JavascriptInterface fun openPhoneSettings() { main.post { nav.go(Screen.Permissions) } }
    @JavascriptInterface fun openScreenTime() { main.post { nav.go(Screen.ScreenTime(ctx.hb.store.myId)) } }
}
