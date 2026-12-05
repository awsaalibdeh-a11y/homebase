package app.homebase.family

import android.Manifest
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import kotlin.math.sqrt

/**
 * Opal 8.3 phone protections. The rules come from the family's parents (/api/opal/guard, cached so they still work offline),
 * and only what a rule needs is reported back: the app, the time and the kind of thing, never what was on screen.
 */
object GuardState {
    @Volatile var guard: JSONObject = JSONObject()
    @Volatile var focusUntil = 0.0
    @Volatile var coworkUntil = 0.0
    @Volatile var coworkMembers = emptySet<Int>()
    @Volatile var bedFrom = -1
    @Volatile var bedTo = -1
    @Volatile var driving = false
    @Volatile var guestPkg = ""
    @Volatile var guestUntil = 0L
    val cooldown = HashMap<String, Long>()                             // app -> blocked until (Screen Shield's 15-second cool-down)

    fun on(key: String) = guard.optBoolean(key, false)
    fun sub(key: String): JSONObject = guard.optJSONObject(key) ?: JSONObject()
    fun exempt(pkg: String): Boolean { val a = guard.optJSONArray("exempt") ?: return false; for (i in 0 until a.length()) if (a.optString(i) == pkg) return true; return false }
    val guest get() = guestPkg.isNotEmpty() && guestUntil > System.currentTimeMillis()

    /** Minutes from midnight, local. */
    fun nowMin(): Int { val t = LocalDateTime.now(); return t.hour * 60 + t.minute }
    fun bedtimeNow(): Boolean {
        if (bedFrom < 0 || bedTo < 0) return false
        val h = LocalDateTime.now().hour
        return if (bedFrom <= bedTo) h in bedFrom until bedTo else h >= bedFrom || h < bedTo
    }
    fun schoolNow(): Boolean {
        val s = sub("school"); if (!s.optBoolean("on")) return false
        val d = LocalDate.now().dayOfWeek.value - 1
        val days = s.optJSONArray("days"); var ok = false
        if (days != null) for (i in 0 until days.length()) if (days.optInt(i) == d) ok = true
        if (!ok) return false
        fun mm(t: String) = t.split(":").let { (it.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (it.getOrNull(1)?.toIntOrNull() ?: 0) }
        return nowMin() in mm(s.optString("from", "08:00")) until mm(s.optString("to", "15:00"))
    }
    fun sabbathNow(): Boolean {
        val s = sub("sabbath"); if (!s.optBoolean("on")) return false
        if (LocalDate.now().dayOfWeek.value - 1 != s.optInt("day", 6)) return false
        return LocalDateTime.now().hour in s.optInt("from", 9) until s.optInt("to", 13)
    }
    fun holdNotifications(): Boolean = on("slowfeed") || driving || focusUntil > System.currentTimeMillis() / 1000.0 || (on("dmcurfew") && bedtimeNow())
}

private val MESSAGING = setOf("com.whatsapp", "com.facebook.orca", "org.telegram.messenger", "com.discord", "org.thoughtcrime.securesms", "com.snapchat.android",
    "com.instagram.android", "com.kik.android", "com.viber.voip", "jp.naver.line.android", "com.tencent.mm", "com.zhiliaoapp.musically", "tv.twitch.android.app", "com.instagram.barcelona")
private val AI_CHAT = setOf("com.openai.chatgpt", "com.google.android.apps.bard", "com.anthropic.claude", "com.microsoft.copilot", "ai.perplexity.app.android", "com.quora.poe", "com.deepseek.chat")
private val CLONERS = setOf("com.lbe.parallel.intl", "com.parallel.space.lite", "com.parallel.space.pro", "com.excelliance.dualaid", "com.ludashi.dualspace", "com.app.hider.master.pro",
    "com.dualspace.multispace.android", "do.multiple.cloner", "com.applisto.appcloner", "com.oasisfeng.island", "com.polestar.super.clone", "multi.parallel.dualspace.cloner")
private val ALWAYS_OK = setOf("com.android.systemui", "com.android.settings", "com.google.android.dialer", "com.android.dialer", "com.samsung.android.dialer", "com.android.phone",
    "com.google.android.apps.maps", "com.android.camera", "com.android.camera2", "com.google.android.GoogleCamera", "com.sec.android.app.camera", "com.android.emergency",
    "com.google.android.apps.messaging", "com.android.mms", "com.google.android.calculator", "com.android.calculator2", "com.sec.android.app.popupcalculator")

fun isMessaging(pkg: String) = pkg in MESSAGING

class Guardian(private val ctx: Context) {
    private val store get() = ctx.hb.store
    private val main = Handler(Looper.getMainLooper())
    private var fg: String? = null
    private var scanned = 0L
    private var lastFetch = 0L
    private var lastState = 0L
    private val labels = HashMap<String, Pair<String, Int>>()
    private val card by lazy { CardOverlay(ctx) }
    // sessions
    private var sessionPkg = ""; private var sessionStart = 0L; private var bumpAt = 20; private var reported = false
    private var screenStart = 0L; private var eyeShown = 0L
    private var lastHighPkg = ""; private var lastHighStart = 0L; private var lastHighEnd = 0L
    private var lastHome = 0L
    // hearing, taper, sleep
    private var loudMs = 0L; private var loudDay = ""; private var lastTick = 0L
    private var taperOn = false
    private var lastNightUse = 0L

    private fun label(pkg: String): Pair<String, Int> = labels.getOrPut(pkg) {
        runCatching { val ai = ctx.packageManager.getApplicationInfo(pkg, 0); ctx.packageManager.getApplicationLabel(ai).toString() to (if (Build.VERSION.SDK_INT >= 26) ai.category else -1) }.getOrDefault(pkg to -1)
    }
    private fun high(pkg: String): Boolean { val c = ScreenTimeLogic.classify(pkg, label(pkg).second); return c == "play" || c == "watch" || c == "social" }
    private fun passive(pkg: String): Boolean { val c = ScreenTimeLogic.classify(pkg, label(pkg).second); return c == "watch" || c == "social" }

    private fun report(kind: String, vararg pairs: Pair<String, Any?>) {
        ctx.hb.scope.launch {
            runCatching {
                ctx.hb.api.raw("POST", "/api/opal/device", buildJsonObject {
                    put("kind", JsonPrimitive(kind))
                    pairs.forEach { (k, v) -> when (v) { is Boolean -> put(k, JsonPrimitive(v)); is Number -> put(k, JsonPrimitive(v)); null -> Unit; is List<*> -> put(k, kotlinx.serialization.json.JsonArray(v.map { JsonPrimitive(it.toString()) })); else -> put(k, JsonPrimitive(v.toString())) } }
                })
            }
        }
    }

    suspend fun refresh(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastFetch < 5 * 60_000L && store.text("guard").isNotEmpty()) { apply(store.text("guard")); return }
        lastFetch = now
        val body = runCatching { ctx.hb.api.raw("GET", "/api/opal/guard") }.getOrNull()
        if (body != null) store.saveText("guard", body)
        apply(body ?: store.text("guard"))
    }

    private fun apply(body: String) {
        val o = runCatching { JSONObject(body) }.getOrNull() ?: return
        GuardState.guard = o.optJSONObject("guard") ?: JSONObject()
        GuardState.focusUntil = o.optDouble("focus_until", 0.0)
        o.optJSONObject("cowork")?.let { c ->
            GuardState.coworkUntil = c.optDouble("until", 0.0)
            val a = c.optJSONArray("members"); GuardState.coworkMembers = if (a == null) emptySet() else (0 until a.length()).map { a.optInt(it) }.toSet()
        }
        o.optJSONObject("bedtime")?.let { GuardState.bedFrom = it.optInt("from", -1); GuardState.bedTo = it.optInt("to", -1) }
    }

    private fun foreground(now: Long): String? {
        val usage = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val events = usage.queryEvents(if (scanned == 0L) now - 15_000 else scanned - 500, now)
        val e = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            if (e.eventType == UsageEvents.Event.ACTIVITY_RESUMED) fg = e.packageName
            else if (e.eventType == UsageEvents.Event.ACTIVITY_PAUSED && fg == e.packageName) fg = null
        }
        scanned = now
        return fg
    }

    private fun sendHome(title: String, text: String) {
        val now = System.currentTimeMillis()
        ctx.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        if (now - lastHome > 8_000) { lastHome = now; main.post { card.show(title, text, listOf("OK" to {})) } }
    }

    /** Every couple of seconds, from the service. */
    suspend fun tick() {
        if (store.isParent || !store.signedIn) return
        refresh()
        val now = System.currentTimeMillis()
        val power = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        val interactive = power.isInteractive
        val dt = if (lastTick == 0L) 0L else minOf(now - lastTick, 10_000L); lastTick = now
        sleepWatch(interactive, now)
        audio(dt)
        if (now - lastState > 30 * 60_000L) { lastState = now; stateReport() }
        dock()
        if (!interactive) { screenStart = 0L; sessionPkg = ""; return }
        if (screenStart == 0L) screenStart = now
        if (!ScreenTimeTracker.hasAccess(ctx)) return
        val pkg = foreground(now) ?: return
        if (pkg == ctx.packageName || pkg.contains("launcher") || pkg in ALWAYS_OK || pkg.contains("inputmethod") || pkg.contains("keyboard")) { endSession(now); return }
        val name = label(pkg).first
        val isHigh = high(pkg)
        // 1. pass the phone: only the one app
        if (GuardState.guest) { if (pkg != GuardState.guestPkg) sendHome("Guest mode", "Only ${label(GuardState.guestPkg).first} for now. The owner can end guest mode in Opal."); return }
        if ((GuardState.cooldown[pkg] ?: 0L) > now) { sendHome("Content Shield", "Take a short break from $name."); return }
        val me = store.myId
        when {
            isHigh && GuardState.sabbathNow() -> { sendHome("Offline time", "Games, videos and feeds are off until ${GuardState.sub("sabbath").optInt("to", 13)}:00. Camera, music, maps and calls still work."); return }
            (isHigh || pkg in MESSAGING) && GuardState.schoolNow() -> { sendHome("School hours", "$name opens again after school. Calls, maps and the calculator still work."); return }
            isHigh && GuardState.coworkUntil > now / 1000.0 && me in GuardState.coworkMembers -> { sendHome("Study session", "Leisure apps are paused until the session ends."); return }
            pkg in AI_CHAT && GuardState.on("aihomework") && (GuardState.schoolNow() || (GuardState.coworkUntil > now / 1000.0 && me in GuardState.coworkMembers)) -> {
                report("aihomework", "app" to name)
                sendHome("Try the study helper", "During homework time, use Opal's study helper. It gives hints so you learn it yourself."); return
            }
            pkg in MESSAGING && GuardState.on("dmcurfew") && GuardState.bedtimeNow() -> { sendHome("Night mode", "Messages and live streams rest until morning. Music, podcasts and books still work."); return }
        }
        if (isHigh && morningLocked()) { main.post { morningCard() }; ctx.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return }
        // cool-down between high-stimulation apps
        if (isHigh && GuardState.on("cooldown") && !GuardState.exempt(pkg)) {
            if (pkg != lastHighPkg) {
                val gap = now - lastHighEnd
                if (lastHighPkg.isNotEmpty() && lastHighEnd > 0 && lastHighEnd - lastHighStart > 10 * 60_000L && gap < 15 * 60_000L) {
                    val left = (15 * 60_000L - gap) / 60_000L + 1
                    sendHome("Cool-down", "You just came off ${label(lastHighPkg).first}. Have a $left-minute break before $name. Your brain will thank you."); return
                }
                lastHighPkg = pkg; lastHighStart = now
            }
            lastHighEnd = now
        }
        // sessions: speed bump, rabbit-hole report
        if (pkg != sessionPkg) { sessionPkg = pkg; sessionStart = now; bumpAt = 20; reported = false }
        val sessMin = ((now - sessionStart) / 60_000L).toInt()
        if (passive(pkg) && GuardState.on("speedbump") && sessMin >= bumpAt) {
            bumpAt = sessMin + 20
            main.post { card.show("$sessMin minutes of $name", "Still enjoying it, or just scrolling? A quick stretch resets your brain.", listOf("Close it" to { ctx.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }, "Keep going" to {})) }
        }
        if (passive(pkg) && sessMin >= 45 && !reported) { reported = true; report("session", "app" to name, "minutes" to sessMin) }
        // 20-20-20
        if (GuardState.on("eyebreak") && now - screenStart > 20 * 60_000L && now - eyeShown > 20 * 60_000L) {
            eyeShown = now; screenStart = now
            main.post { card.countdown("Eye break", "Look at something about 20 feet (6 m) away for 20 seconds.", 20) }
        }
    }

    private fun endSession(now: Long) { sessionPkg = "" }

    // -------------------------------------------------------------- morning first-unlock
    private fun morningLocked(): Boolean {
        val m = GuardState.sub("morning")
        if (!m.optBoolean("on")) return false
        val h = LocalDateTime.now().hour
        return h in 4 until m.optInt("until", 11) && store.text("morningDone") != LocalDate.now().toString()
    }

    private fun morningCard() {
        val items = GuardState.sub("morning").optJSONArray("items")
        val list = if (items == null) listOf("Brush teeth", "Get dressed") else (0 until items.length()).map { items.optString(it) }
        card.checklist("Morning first", "Finish these, or step outside for a few minutes, and your apps unlock.", list,
            onDone = { outside -> store.saveText("morningDone", LocalDate.now().toString()); report("morning", "outside" to outside) })
    }

    // -------------------------------------------------------------- volume, hearing guard, bedtime taper
    private fun audio(dt: Long) {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val vol = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        val today = LocalDate.now().toString()
        if (loudDay != today) { loudDay = today; loudMs = 0 }
        if (GuardState.on("hearing") && am.isMusicActive && headphones(am) && vol > max * 0.75) {
            loudMs += dt
            if (loudMs > 60 * 60_000L) {
                runCatching { am.setStreamVolume(AudioManager.STREAM_MUSIC, (max * 0.6).toInt(), AudioManager.FLAG_SHOW_UI) }
                loudMs = 0
                main.post { card.show("Saving your ears", "An hour of loud headphones. Opal turned it down a little; your hearing doesn't grow back.", listOf("OK" to {})) }
                report("hearing")
            }
        }
        // bedtime taper: the last 45 minutes before bedtime, volume and light come down step by step
        val from = GuardState.bedFrom
        val inTaper = GuardState.on("taper") && from >= 0 && run { val start = from * 60 - 45; val n = GuardState.nowMin(); val s = (start + 1440) % 1440; val d = (n - s + 1440) % 1440; d in 0 until 45 }
        if (inTaper) {
            val start = (from * 60 - 45 + 1440) % 1440
            val p = ((GuardState.nowMin() - start + 1440) % 1440) / 45f
            val cap = (max * (0.8f - 0.45f * p)).toInt().coerceAtLeast(1)
            if (vol > cap) runCatching { am.setStreamVolume(AudioManager.STREAM_MUSIC, cap, 0) }
            if (Settings.System.canWrite(ctx)) runCatching {
                Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                val b = Settings.System.getInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128); val capB = (200 * (1f - 0.6f * p)).toInt()
                if (b > capB) Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, capB)
            }
            main.post { card.warm(0.06f + 0.22f * p) }
            taperOn = true
        } else if (taperOn) { taperOn = false; main.post { card.warm(0f) } }
    }

    private fun headphones(am: AudioManager): Boolean = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
        it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
            (Build.VERSION.SDK_INT >= 31 && it.type == AudioDeviceInfo.TYPE_BLE_HEADSET)
    }

    // -------------------------------------------------------------- charging dock at bedtime
    private fun dock() {
        if (!GuardState.on("dock") || GuardState.bedFrom < 0) return
        val today = LocalDate.now().toString()
        if (store.text("dockDay") == today) return
        if (GuardState.nowMin() < GuardState.bedFrom * 60 + 15 || GuardState.nowMin() > GuardState.bedFrom * 60 + 120) return
        store.saveText("dockDay", today)
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        report("dock", "charging" to bm.isCharging)
    }

    // -------------------------------------------------------------- sleep: the last use at night and the first in the morning
    private fun sleepWatch(interactive: Boolean, now: Long) {
        if (!interactive) return
        val h = LocalDateTime.now().hour
        if (h >= 20 || h < 4) { lastNightUse = now; store.saveText("lastNight", (now / 1000).toString()); return }
        val today = LocalDate.now().toString()
        if (h in 4..12 && store.text("sleepDay") != today) {
            store.saveText("sleepDay", today)
            val last = store.text("lastNight").toLongOrNull() ?: 0L
            if (last > 0 && now / 1000 - last < 16 * 3600) report("sleep", "last" to last, "first" to now / 1000)
        }
    }

    // -------------------------------------------------------------- tamper and setup checks
    fun stateReport() {
        val ops = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val vpn = runCatching { cm.getNetworkCapabilities(cm.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }.getOrDefault(false)
        val cloners = CLONERS.filter { runCatching { ctx.packageManager.getPackageInfo(it, 0); true }.getOrDefault(false) }.map { label(it).first }
        report("state", "safe_mode" to ctx.packageManager.isSafeMode, "usage" to ScreenTimeTracker.hasAccess(ctx), "overlay" to Settings.canDrawOverlays(ctx),
            "shield" to shieldOn(ctx), "listener" to listenerOn(ctx), "vpn" to vpn, "cloners" to cloners)
        steps()
        vault()
    }

    // -------------------------------------------------------------- steps
    private var stepSensor: SensorEventListener? = null
    private fun steps() {
        if (!GuardState.on("steps") || Build.VERSION.SDK_INT >= 29 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED) return
        val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val s = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) ?: return
        if (stepSensor != null) return
        stepSensor = object : SensorEventListener {
            override fun onSensorChanged(e: SensorEvent) {
                val total = e.values[0].toLong(); val today = LocalDate.now().toString()
                if (store.text("stepDay") != today || (store.text("stepBase").toLongOrNull() ?: Long.MAX_VALUE) > total) { store.saveText("stepDay", today); store.saveText("stepBase", total.toString()) }
                val steps = total - (store.text("stepBase").toLongOrNull() ?: total)
                sm.unregisterListener(this); stepSensor = null
                report("steps", "steps" to steps)
            }
            override fun onAccuracyChanged(s: Sensor?, a: Int) {}
        }
        sm.registerListener(stepSensor, s, SensorManager.SENSOR_DELAY_NORMAL)
    }

    // -------------------------------------------------------------- the lock-screen medical card
    private fun vault() {
        val nm = NotificationManagerCompat.from(ctx)
        if (!GuardState.on("vault")) { nm.cancel(7310); return }
        ctx.hb.scope.launch {
            val body = runCatching { ctx.hb.api.raw("GET", "/api/opal/medical") }.getOrNull() ?: return@launch
            store.saveText("medical", body)
            val o = runCatching { JSONObject(body) }.getOrNull() ?: return@launch
            val arr = o.optJSONArray("people") ?: o.optJSONArray("medical") ?: return@launch
            var mine: JSONObject? = null
            for (i in 0 until arr.length()) { val p = arr.optJSONObject(i); if (p?.optInt("member") == store.myId || p?.optInt("id") == store.myId) mine = p }
            val d = mine?.optJSONObject("data") ?: mine ?: return@launch
            val text = d.keys().asSequence().filter { it !in setOf("member", "id", "name", "updated", "data") && d.optString(it).isNotBlank() && d.optString(it) != "null" }
                .joinToString("\n") { "${it.replace('_', ' ').replaceFirstChar { c -> c.uppercase() }}: ${d.optString(it)}" }
            if (text.isBlank()) return@launch
            val n = NotificationCompat.Builder(ctx, Notifications.CH_QUIET).setSmallIcon(R.drawable.ic_stat_home).setContentTitle("Medical ID: ${store.myName}")
                .setContentText(text.lineSequence().first()).setStyle(NotificationCompat.BigTextStyle().bigText(text)).setOngoing(true).setSilent(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setPriority(NotificationCompat.PRIORITY_LOW).build()
            runCatching { nm.notify(7310, n) }
        }
    }

    // -------------------------------------------------------------- driving and crash check (fed by the location fixes)
    private var fastFixes = 0; private var slowSince = 0L; private var passengerUntil = 0L
    private var lastFast = 0L
    private var accel: SensorEventListener? = null

    fun onFix(speed: Float) {
        val now = System.currentTimeMillis()
        if (speed > 7f) { fastFixes++; lastFast = now; slowSince = 0L } else { fastFixes = 0; if (slowSince == 0L) slowSince = now }
        if (GuardState.on("driving") && !GuardState.driving && fastFixes >= 2 && passengerUntil < now) {
            GuardState.driving = true
            report("driving", "on" to true)
            main.post {
                card.show("Moving fast", "If you're driving, Opal is holding your notifications until you stop. Eyes on the road.",
                    listOf("I'm a passenger" to { GuardState.driving = false; passengerUntil = System.currentTimeMillis() + 3 * 3600_000L; report("driving", "on" to false) }, "OK" to {}))
            }
        }
        if (GuardState.driving && slowSince > 0 && now - slowSince > 5 * 60_000L) { GuardState.driving = false; OpalListener.flush(ctx, "You've stopped") }
        if (GuardState.on("crash")) { if (now - lastFast < 90_000L) startAccel() else stopAccel() }
    }

    private fun startAccel() {
        if (accel != null) return
        val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val s = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
        accel = object : SensorEventListener {
            override fun onSensorChanged(e: SensorEvent) {
                val g = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2]) / 9.81f
                if (g > 4.5f) { stopAccel(); main.post { CrashCheck.start(ctx) } }
            }
            override fun onAccuracyChanged(s: Sensor?, a: Int) {}
        }
        sm.registerListener(accel, s, SensorManager.SENSOR_DELAY_GAME)
    }
    private fun stopAccel() { accel?.let { (ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager).unregisterListener(it) }; accel = null }

    // -------------------------------------------------------------- new apps
    val installs = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.getBooleanExtra(Intent.EXTRA_REPLACING, false) || !GuardState.on("installs") || store.isParent) return
            val pkg = i.data?.schemeSpecificPart ?: return
            labels.remove(pkg)
            report("install", "app" to label(pkg).first, "pkg" to pkg)
            if (pkg in CLONERS) stateReport()
        }
    }
    fun registerInstalls() { runCatching { ContextCompat.registerReceiver(ctx, installs, IntentFilter(Intent.ACTION_PACKAGE_ADDED).apply { addDataScheme("package") }, ContextCompat.RECEIVER_EXPORTED) } }
    fun stop() { runCatching { ctx.unregisterReceiver(installs) }; stopAccel(); main.post { card.hide(); card.warm(0f) } }

    companion object {
        fun shieldOn(ctx: Context) = (Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: "").contains(ctx.packageName + "/")
        fun listenerOn(ctx: Context) = NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)
        fun send(ctx: Context, kind: String, vararg pairs: Pair<String, Any?>) {
            ctx.hb.scope.launch {
                runCatching {
                    ctx.hb.api.raw("POST", "/api/opal/device", buildJsonObject {
                        put("kind", JsonPrimitive(kind))
                        pairs.forEach { (k, v) -> when (v) { is Boolean -> put(k, JsonPrimitive(v)); is Number -> put(k, JsonPrimitive(v)); null -> Unit; else -> put(k, JsonPrimitive(v.toString())) } }
                    })
                }
            }
        }
    }
}

/** A calm card over whatever is on screen (needs "display over other apps", which Opal already asks for the lock screen). */
class CardOverlay(private val ctx: Context) {
    private val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var view: View? = null
    private var tint: View? = null
    private val main = Handler(Looper.getMainLooper())
    private val type get() = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
    private val ink = Color.parseColor("#1B1A17"); private val paper = Color.parseColor("#FFFDF8"); private val forest = Color.parseColor("#1E6B4C")

    private fun dp(v: Int) = (v * ctx.resources.displayMetrics.density).toInt()
    private fun text(t: String, size: Float, bold: Boolean = false, color: Int = ink) = TextView(ctx).apply {
        text = t; textSize = size; setTextColor(color); if (bold) typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD); setPadding(0, 0, 0, dp(8))
    }
    private fun button(t: String, primary: Boolean, click: () -> Unit) = Button(ctx).apply {
        text = t; isAllCaps = false; setTextColor(if (primary) Color.WHITE else ink)
        background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(if (primary) forest else Color.parseColor("#ECE7DD")) }
        setOnClickListener { click() }
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(4), dp(8), dp(4), 0) }
    }
    private fun box(): LinearLayout = LinearLayout(ctx).apply {
        orientation = LinearLayout.VERTICAL; setPadding(dp(22), dp(20), dp(22), dp(18))
        background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(paper) }; elevation = dp(8).toFloat()
    }

    private fun place(v: View, full: Boolean = false) {
        hide()
        if (!Settings.canDrawOverlays(ctx)) return
        val p = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, if (full) WindowManager.LayoutParams.MATCH_PARENT else WindowManager.LayoutParams.WRAP_CONTENT, type,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.CENTER; dimAmount = 0.45f; flags = flags or WindowManager.LayoutParams.FLAG_DIM_BEHIND }
        val wrap = LinearLayout(ctx).apply { setPadding(dp(18), 0, dp(18), 0); addView(v, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)) }
        runCatching { wm.addView(wrap, p); view = wrap }
    }

    fun show(title: String, body: String, buttons: List<Pair<String, () -> Unit>>, autoHideSec: Int = 0) {
        val b = box(); b.addView(text(title, 21f, true)); b.addView(text(body, 15f))
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        buttons.forEachIndexed { i, (t, f) -> row.addView(button(t, i == buttons.lastIndex) { hide(); f() }) }
        b.addView(row); place(b)
        if (autoHideSec > 0) main.postDelayed({ hide() }, autoHideSec * 1000L)
    }

    fun countdown(title: String, body: String, seconds: Int) {
        val b = box(); b.addView(text(title, 21f, true)); b.addView(text(body, 15f))
        val n = text("$seconds", 34f, true, forest).apply { gravity = Gravity.CENTER }
        b.addView(n); b.addView(LinearLayout(ctx).apply { addView(button("Skip", false) { hide() }) })
        place(b)
        var left = seconds
        val r = object : Runnable { override fun run() { left--; if (left <= 0 || view == null) hide() else { n.text = "$left"; main.postDelayed(this, 1000) } } }
        main.postDelayed(r, 1000)
    }

    fun checklist(title: String, body: String, items: List<String>, onDone: (outside: Boolean) -> Unit) {
        if (view != null) return
        val b = box(); b.addView(text(title, 21f, true)); b.addView(text(body, 15f))
        val boxes = items.map { CheckBox(ctx).apply { text = it; textSize = 16f; setTextColor(ink) } }
        boxes.forEach { b.addView(it) }
        val status = text("", 13f, color = Color.parseColor("#6D675D"))
        b.addView(status)
        val row = LinearLayout(ctx)
        row.addView(button("I'm outside", false) { measureLight(status) { hide(); onDone(true) } })
        row.addView(button("Done", true) { if (boxes.all { it.isChecked }) { hide(); onDone(false) } else status.text = "Tick everything first." })
        b.addView(row); place(b)
    }

    /** Daylight is far brighter than any room: about two minutes of it out of three unlocks the morning. */
    private fun measureLight(status: TextView, ok: () -> Unit) {
        val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val s = sm.getDefaultSensor(Sensor.TYPE_LIGHT) ?: run { status.text = "This phone has no light sensor. Use the checklist."; return }
        var bright = 0L; var last = System.currentTimeMillis(); val start = last
        status.text = "Hold the phone screen-up outside…"
        val l = object : SensorEventListener {
            override fun onSensorChanged(e: SensorEvent) {
                val now = System.currentTimeMillis()
                if (e.values[0] > 1500f) bright += now - last
                last = now
                status.text = "Daylight: ${bright / 1000} of 120 seconds"
                if (bright > 120_000L) { sm.unregisterListener(this); ok() }
                else if (now - start > 6 * 60_000L) { sm.unregisterListener(this); status.text = "Not bright enough. Try outside, or use the checklist." }
            }
            override fun onAccuracyChanged(s: Sensor?, a: Int) {}
        }
        sm.registerListener(l, s, SensorManager.SENSOR_DELAY_NORMAL)
    }

    /** A warm, dim filter for the last minutes before bed (touches pass through it). */
    fun warm(alpha: Float) {
        if (alpha <= 0f) { tint?.let { runCatching { wm.removeView(it) } }; tint = null; return }
        if (!Settings.canDrawOverlays(ctx)) return
        val v = tint ?: View(ctx).also { t ->
            val p = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, type,
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS, PixelFormat.TRANSLUCENT)
            if (Build.VERSION.SDK_INT >= 31) p.alpha = 0.8f
            runCatching { wm.addView(t, p); tint = t }
        }
        v.setBackgroundColor(Color.argb((alpha.coerceIn(0f, 0.3f) * 255).toInt(), 255, 140, 30))
    }

    fun hide() { view?.let { runCatching { wm.removeView(it) } }; view = null }

    /** Bedside audio: a black screen at the lowest brightness so stories or music keep playing without light. Long-press to leave. */
    fun bedside() {
        if (!Settings.canDrawOverlays(ctx)) return
        val v = LinearLayout(ctx).apply {
            gravity = Gravity.CENTER; setBackgroundColor(Color.BLACK)
            addView(TextView(ctx).apply { text = "Audio only. Hold to leave."; textSize = 13f; setTextColor(Color.parseColor("#3A3833")) })
        }
        val p = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, type,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_FULLSCREEN, PixelFormat.OPAQUE).apply { screenBrightness = 0.01f }
        v.setOnLongClickListener { runCatching { wm.removeView(v) }; true }
        runCatching { wm.addView(v, p) }
        main.postDelayed({ (v.getChildAt(0) as? TextView)?.text = "" }, 4000)
    }
}

/** After a hard impact while moving: 15 seconds to say "I'm OK", then the family gets an SOS with the location. */
object CrashCheck {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var pending: Runnable? = null
    const val ID = 7311

    fun start(ctx: Context) {
        if (pending != null) return
        val app = ctx.applicationContext
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val ok = PendingIntent.getBroadcast(app, 60, Intent(app, ActionReceiver::class.java).setAction("crash_ok"), flags)
        val open = PendingIntent.getActivity(app, 61, Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
        val n = NotificationCompat.Builder(app, Notifications.CH_SOS).setSmallIcon(R.drawable.ic_stat_home).setContentTitle("Are you OK?")
            .setContentText("That looked like a crash. Opal will tell your family in 15 seconds unless you tap I'm OK.").setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM).setOngoing(true).setFullScreenIntent(open, true).addAction(0, "I'm OK", ok).setTimeoutAfter(16_000).build()
        runCatching { NotificationManagerCompat.from(app).notify(ID, n) }
        val r = Runnable {
            pending = null
            NotificationManagerCompat.from(app).cancel(ID)
            val s = app.hb.store
            app.hb.scope.launch { runCatching { app.hb.api.send("sos", "Opal detected a possible crash and got no answer.", 0, s.lastLat.toDouble().takeIf { it != 0.0 }, s.lastLng.toDouble().takeIf { it != 0.0 }) } }
            Guardian.send(app, "crash", "ok" to false)
        }
        pending = r
        main.postDelayed(r, 15_000)
    }

    fun ok(ctx: Context) {
        pending?.let { main.removeCallbacks(it) }; pending = null
        NotificationManagerCompat.from(ctx).cancel(ID)
        Guardian.send(ctx, "crash", "ok" to true)
    }
}
