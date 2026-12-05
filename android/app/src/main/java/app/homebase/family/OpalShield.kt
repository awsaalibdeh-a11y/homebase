package app.homebase.family

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.Gravity
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** On-device text rules for the Screen Shield. Strong words block on their own; weak ones only count together. */
object ShieldRules {
    data class Rule(val cat: String, val strong: List<String>, val weak: List<String>)
    val RULES = listOf(
        Rule("explicit", listOf("pornhub", "xvideos", "xnxx", "xhamster", "onlyfans.com", "redtube", "youporn", "brazzers", "hentai", "nsfw content", "porn video", "sex video", "nude pics", "send nudes"),
            listOf("nude", "naked", "nsfw", "horny", "18+ only", "xxx", "sexy pics", "boobs", "porn")),
        Rule("violence", listOf("beheading", "gore video", "execution video", "liveleak", "best gore", "dead body footage", "real murder video"),
            listOf("gore", "graphic content", "blood everywhere", "brutal fight", "shot dead", "watch him die")),
        Rule("selfharm", listOf("how to kill yourself", "best way to kill myself", "suicide method", "pro ana", "proana", "thinspo", "thinspiration", "meanspo", "how to cut yourself", "self harm tips"),
            listOf("bonespo", "skinny goals", "purge tips", "hide your cuts")),
        Rule("hate", listOf("kill yourself", "kys", "go die", "everyone hates you", "you should die"),
            listOf("loser", "ugly", "worthless", "freak", "nobody likes you")),
        Rule("scam", listOf("free robux", "robux generator", "free v-bucks", "free vbucks", "v-bucks generator", "claim your prize", "you have won a", "verify your account to claim", "enter your password to claim", "free discord nitro",
            "guaranteed returns", "double your bitcoin", "double your crypto", "send crypto to receive", "crypto giveaway", "investment platform with daily profit", "copy my trades", "forex signals vip", "100x guaranteed", "connect your wallet to claim", "seed phrase"),
            listOf("claim now", "limited time", "verify your account", "gift card", "you won", "passive income", "trading signals", "airdrop", "wallet", "usdt", "bitcoin", "profit daily", "dm me to invest", "financial freedom")))
    private val SUPPORT = listOf("helpline", "988", "samaritans", "childline", "you are not alone", "get help", "crisis line", "talk to someone")

    /** The category to block, or null. level: strict | balanced | high */
    fun check(text: String, level: String): String? {
        val t = text.lowercase()
        if (SUPPORT.any { t.contains(it) }) return null                       // help pages about self-harm are never blocked
        for (r in RULES) {
            val strong = r.strong.count { t.contains(it) }
            val weak = r.weak.count { Regex("\\b" + Regex.escape(it) + "\\b").containsMatchIn(t) }
            val hit = when (level) { "strict" -> strong >= 1 || weak >= 2; "balanced" -> strong >= 1 || weak >= 3; else -> strong >= 2 || (strong >= 1 && weak >= 1) }
            if (hit) return r.cat
        }
        return null
    }

    private val TRICKS = listOf("expires in", "limited time offer", "last chance", "only today", "offer ends", "loot box", "gacha", "spin the wheel", "don't lose your streak", "streak will end", "mystery box", "daily deal ends")
    fun trick(text: String): Boolean { val t = text.lowercase(); return TRICKS.any { t.contains(it) } }

    private val LIVE = listOf("go live", "start live video", "start broadcast", "go live now", "live video", "start a live", "you're live", "you are live")
    /** A "go live" screen in a social app (the camera-to-everyone button). */
    fun goingLive(text: String): Boolean { val t = text.lowercase(); return LIVE.any { t.contains(it) } && (t.contains("camera") || t.contains("viewers") || t.contains("audience") || t.contains("start") || t.contains("broadcast")) }

    private val ADS = listOf("sponsored", "promoted", "paid partnership", "#ad ", " ad ·", "advertisement", "includes paid promotion")
    fun ad(text: String): Boolean { val t = " " + text.lowercase() + " "; return ADS.any { t.contains(it) } }
}

/**
 * Screen Shield: an accessibility service (the child sees it switched on in Settings and can read what it does). It reads the text on screen
 * in memory, every few seconds while a social, video, game or browser app is open, and never stores or uploads it. When a rule matches,
 * it covers the screen, goes home, pauses that app for 15 seconds, and tells the parents only the app, the time and the category.
 */
class OpalShield : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private var lastScan = 0L
    private var overlay: LinearLayout? = null
    private val badgeAt = HashMap<String, Long>()
    private var leakAt = HashMap<String, Long>()
    private val CATS = mapOf("explicit" to "explicit content", "violence" to "graphic violence", "selfharm" to "harmful self-harm content", "hate" to "hateful or bullying content", "scam" to "a scam page", "live" to "a live video")

    override fun onServiceConnected() { Guardian.send(this, "state", "shield" to true, "usage" to ScreenTimeTracker.hasAccess(this), "overlay" to android.provider.Settings.canDrawOverlays(this), "listener" to Guardian.listenerOn(this)) }

    override fun onAccessibilityEvent(e: AccessibilityEvent) {
        val store = hb.store
        if (store.isParent || !store.signedIn) return
        val pkg = e.packageName?.toString() ?: return
        if (pkg == packageName || pkg.startsWith("com.android.systemui") || pkg.contains("launcher") || pkg.contains("inputmethod") || pkg.contains("keyboard")) return
        if (GuardState.guest || GuardState.exempt(pkg)) return
        if (e.eventType == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED) { leak(e, pkg); return }
        val level = GuardState.guard.optString("shield", "off")
        val now = System.currentTimeMillis()
        if (now - lastScan < 2500) return
        val cat0 = ScreenTimeLogic.classify(pkg, runCatching { if (Build.VERSION.SDK_INT >= 26) packageManager.getApplicationInfo(pkg, 0).category else -1 }.getOrDefault(-1))
        if (cat0 == null && !isMessaging(pkg)) return                         // school, maps, settings, camera: never scanned
        if (!(getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive) return
        val battery = (getSystemService(Context.BATTERY_SERVICE) as BatteryManager).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        if (battery in 1..14) return                                           // battery saver: no scanning under 15%
        lastScan = now
        val root = rootInActiveWindow ?: return
        val sb = StringBuilder()
        collect(root, sb, intArrayOf(0))
        val text = sb.toString()
        if (level != "off") {
            ShieldRules.check(text, level)?.let { cat -> block(pkg, cat); return }
        }
        if (GuardState.on("livelock") && cat0 != null && ShieldRules.goingLive(text) && GuardState.guard.optDouble("live_until", 0.0) * 1000 < now) {
            GuardState.cooldown[pkg] = now + 15_000
            performGlobalAction(GLOBAL_ACTION_BACK)
            main.post { badge("Going live is paused", "Live videos reach strangers in real time. Ask a parent: they can allow it for an hour in Opal.") }
            Guardian.send(this, "incident", "app" to label(pkg), "cat" to "live")
            return
        }
        if (GuardState.guard.optBoolean("adbadge", true) && cat0 != null && ShieldRules.ad(text) && now - (badgeAt["ad:$pkg"] ?: 0L) > 15 * 60_000L) {
            badgeAt["ad:$pkg"] = now
            main.post { badge("That's an ad", "Someone paid for this post to reach you. It's trying to sell something, even when it looks like a normal video.") }
        }
        if (GuardState.on("darkpatterns") && cat0 == "play" && ShieldRules.trick(text) && now - (badgeAt[pkg] ?: 0L) > 10 * 60_000L) {
            badgeAt[pkg] = now
            main.post { badge("Game trick spotted", "Timers and \"last chance\" offers are made to rush you. Nothing is lost by waiting.") }
        }
    }

    private fun collect(n: AccessibilityNodeInfo?, sb: StringBuilder, count: IntArray) {
        if (n == null || count[0] > 500 || sb.length > 6000) return
        count[0]++
        n.text?.let { sb.append(it).append(' ') }
        n.contentDescription?.let { sb.append(it).append(' ') }
        for (i in 0 until n.childCount) collect(n.getChild(i), sb, count)
    }

    private fun label(pkg: String) = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)

    private fun block(pkg: String, cat: String) {
        GuardState.cooldown[pkg] = System.currentTimeMillis() + 15_000
        performGlobalAction(GLOBAL_ACTION_HOME)
        val name = label(pkg)
        var id = 0
        hb.scope.launch {
            id = runCatching {
                val r = hb.api.raw("POST", "/api/opal/device", buildJsonObject { put("kind", JsonPrimitive("incident")); put("app", JsonPrimitive(name)); put("cat", JsonPrimitive(cat)) })
                Net.parseToJsonElement(r).jsonObject["id"]?.jsonPrimitive?.intOrNull ?: 0
            }.getOrDefault(0)
        }
        main.post { cover(name, CATS[cat] ?: "something unsafe") { if (id > 0) Guardian.send(this, "mistake", "id" to id) } }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun cover(app: String, what: String, mistake: () -> Unit) {
        hide()
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val ink = Color.parseColor("#1B1A17")
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(dp(32), dp(32), dp(32), dp(32)); setBackgroundColor(Color.parseColor("#F4F1EA"))
            addView(TextView(this@OpalShield).apply { text = "Content Shield"; textSize = 26f; setTextColor(ink); typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD); gravity = Gravity.CENTER })
            addView(TextView(this@OpalShield).apply {
                text = "Opal closed $app because it looked like $what. You're not in trouble. Pop-ups and links can show things nobody asked for.\n\nYou can open $app again in 15 seconds. If something upset you, talk to someone you trust."
                textSize = 16f; setTextColor(ink); gravity = Gravity.CENTER; setPadding(0, dp(14), 0, dp(20))
            })
            val row = LinearLayout(this@OpalShield).apply { gravity = Gravity.CENTER }
            fun btn(t: String, primary: Boolean, f: () -> Unit) = Button(this@OpalShield).apply {
                text = t; isAllCaps = false; setTextColor(if (primary) Color.WHITE else ink)
                background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(if (primary) Color.parseColor("#1E6B4C") else Color.parseColor("#ECE7DD")) }
                setOnClickListener { f() }; layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { setMargins(dp(6), 0, dp(6), 0) }
            }
            row.addView(btn("It was a mistake", false) { mistake(); hide(); badge("Thanks", "Your parents will see it was an accidental pop-up.") })
            row.addView(btn("OK", true) { hide() })
            addView(row)
        }
        val p = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.OPAQUE)
        runCatching { wm.addView(box, p); overlay = box }
        main.postDelayed({ hide() }, 20_000)
    }

    private fun badge(title: String, body: String) {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val v = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(12), dp(18), dp(12))
            background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setColor(Color.parseColor("#1B1A17")) }
            addView(TextView(this@OpalShield).apply { text = title; textSize = 15f; setTextColor(Color.WHITE); typeface = Typeface.DEFAULT_BOLD })
            addView(TextView(this@OpalShield).apply { text = body; textSize = 13f; setTextColor(Color.parseColor("#E7DFCF")) })
        }
        val p = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP; y = dp(40); horizontalMargin = 0.04f }
        runCatching { wm.addView(v, p); main.postDelayed({ runCatching { wm.removeView(v) } }, 5000) }
    }

    /** Typing a phone number, address or card into another app gets a gentle reminder (passwords and phone apps are skipped). */
    private fun leak(e: AccessibilityEvent, pkg: String) {
        if (!GuardState.on("leak") || e.isPassword || pkg.contains("dialer") || pkg.contains("contacts") || pkg.contains("phone") || pkg.contains("settings")) return
        val t = e.text?.joinToString(" ") ?: return
        val what = SafetyText.personal(t) ?: return
        val now = System.currentTimeMillis()
        if (now - (leakAt[what] ?: 0L) < 5 * 60_000L) return
        leakAt[what] = now
        main.post { badge("Is that your $what?", "Only share it with people you know in real life. Strangers online can use it to find you.") }
        Guardian.send(this, "leak", "app" to label(pkg), "what" to what)
    }

    private fun hide() { overlay?.let { runCatching { (getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(it) } }; overlay = null }
    override fun onInterrupt() {}
    override fun onDestroy() { hide(); super.onDestroy() }
}
