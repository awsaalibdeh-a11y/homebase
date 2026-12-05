package app.homebase.family

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime

/** Pure checks, easy to test: unkind messages, risky links, being added to a group, personal details being typed. */
object SafetyText {
    private val UNKIND = Regex("\\b(kill yourself|kys|go die|nobody (likes|wants) you|everyone hates you|you'?re (so )?(ugly|fat|worthless|pathetic|a loser|disgusting|stupid)|you should (die|disappear)|loser|freak|retard)\\b", RegexOption.IGNORE_CASE)
    private val SEVERE = Regex("\\b(kill yourself|kys|go die|you should (die|disappear))\\b", RegexOption.IGNORE_CASE)
    private val URL = Regex("(https?://[^\\s]+|\\b[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(com|net|org|io|gg|xyz|top|club|online|site|ru|tk|ml|ga|cf|info|link|shop|app|me|co)(/[^\\s]*)?)", RegexOption.IGNORE_CASE)
    private val SCAMWORDS = Regex("(free[- ]?(robux|v-?bucks|vbucks|skins?|gems|diamonds|nitro)|robux|vbucks|v-bucks|giftcard|gift-card|claim|reward|prize|verify|login|signin|account-?update|wallet|airdrop|nitro|steamcommunity-|discord-?gift)", RegexOption.IGNORE_CASE)
    private val SHORT = setOf("bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly", "rb.gy", "shorturl.at", "goo.su", "ow.ly", "rebrand.ly")
    private val REAL = setOf("roblox.com", "epicgames.com", "fortnite.com", "discord.com", "discord.gg", "steampowered.com", "steamcommunity.com", "google.com", "youtube.com", "apple.com", "microsoft.com", "minecraft.net", "paypal.com")
    private val ADDED = Regex("(added you|you were added|you've been added|invited you to join|joined using this group|added to the group|created group|you joined)", RegexOption.IGNORE_CASE)
    private val PHONE = Regex("(\\+?\\d[\\d \\-]{8,14}\\d)")
    private val ADDRESS = Regex("\\b\\d{1,5}\\s+[a-z][a-z ]{2,30}\\s(street|st|road|rd|avenue|ave|lane|ln|drive|dr|close|way|court|ct|boulevard|blvd|crescent|place|pl)\\b", RegexOption.IGNORE_CASE)
    private val CARD = Regex("\\b(?:\\d[ -]?){13,19}\\b")

    fun unkind(t: String): Int = when { SEVERE.containsMatchIn(t) -> 2; UNKIND.containsMatchIn(t) -> 1; else -> 0 }

    /** The first risky domain in the text, or null. */
    fun riskyLink(t: String): String? {
        for (m in URL.findAll(t)) {
            val raw = m.value.lowercase().removePrefix("http://").removePrefix("https://")
            val host = raw.substringBefore('/').substringBefore('?').removePrefix("www.")
            if (host.isBlank()) continue
            if (REAL.any { host == it || host.endsWith(".$it") }) continue
            val ip = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host)
            val puny = host.contains("xn--")
            val looksLike = REAL.any { r -> val base = r.substringBefore('.'); host.contains(base) }        // roblox-free.xyz, discord-gift.ru
            val scammy = SCAMWORDS.containsMatchIn(raw) || SCAMWORDS.containsMatchIn(t)
            if (ip || puny || looksLike || (host in SHORT && scammy) || (scammy && Regex("\\.(xyz|top|club|online|site|ru|tk|ml|ga|cf|link|shop)$").containsMatchIn(host))) return host
        }
        return null
    }

    fun addedToGroup(t: String) = ADDED.containsMatchIn(t)

    /** "phone number", "home address", "card number", or null. */
    fun personal(t: String): String? {
        CARD.find(t)?.let { m -> val d = m.value.filter { it.isDigit() }; if (d.length in 13..19 && luhn(d)) return "card number" }
        if (ADDRESS.containsMatchIn(t)) return "home address"
        PHONE.find(t)?.let { m -> if (m.value.count { it.isDigit() } in 9..15) return "phone number" }
        return null
    }

    private fun luhn(d: String): Boolean { var s = 0; var alt = false; for (i in d.indices.reversed()) { var n = d[i] - '0'; if (alt) { n *= 2; if (n > 9) n -= 9 }; s += n; alt = !alt }; return s % 10 == 0 }
}

/**
 * Reads the notifications other apps post (only on a child's phone, only after the child or parent turns on notification access).
 * Nothing is uploaded except a category ("an unkind message in WhatsApp"); message text never leaves the phone.
 */
class OpalListener : NotificationListenerService() {
    private var lastNudge = 0L
    private val warnedLinks = HashSet<String>()

    override fun onListenerConnected() { instance = this }
    override fun onListenerDisconnected() { if (instance === this) instance = null }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val store = hb.store
        if (store.isParent || !store.signedIn || sbn.packageName == packageName || sbn.isOngoing) return
        val pkg = sbn.packageName
        val ex = sbn.notification.extras
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val text = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        val all = "$title $text"
        val label = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
        val social = isMessaging(pkg) || ScreenTimeLogic.classify(pkg, -1) == "social"
        val now = System.currentTimeMillis()
        if (GuardState.on("tone") && social) {
            val u = SafetyText.unkind(text)
            if (u > 0) {
                if (now - lastNudge > 10 * 60_000L) {
                    lastNudge = now
                    Notifications.post(this, Notifications.CH_MESSAGES, "That message sounded unkind", "You don't have to reply. Mute or block them, and talk to someone you trust if it keeps happening. It's not your fault.")
                }
                Guardian.send(this, "tone", "app" to label, "severe" to (u == 2))
            }
        }
        if (GuardState.on("links")) {
            SafetyText.riskyLink(all)?.let { host ->
                if (warnedLinks.add(host)) {
                    Notifications.post(this, Notifications.CH_ALERTS, "Careful with that link", "$host looks like a scam (fake prizes, free Robux or V-Bucks, or a copy of a real site). Don't sign in there.")
                    Guardian.send(this, "link", "app" to label, "domain" to host)
                }
            }
        }
        if (GuardState.on("radar") && social && SafetyText.addedToGroup(all)) Guardian.send(this, "radar", "app" to label)
        // slow feed, driving, family time, night message curfew: social pings wait for the next digest
        if (social && GuardState.holdNotifications() && sbn.notification.category != Notification.CATEGORY_CALL) {
            runCatching { cancelNotification(sbn.key) }
            hold(this, label)
        }
    }

    companion object {
        @Volatile var instance: OpalListener? = null
        private val DIGEST_HOURS = listOf(12, 16, 20)

        private fun hold(ctx: Context, label: String) {
            val s = ctx.hb.store
            val o = runCatching { JSONObject(s.text("held")) }.getOrDefault(JSONObject())
            o.put(label, o.optInt(label) + 1)
            s.saveText("held", o.toString())
        }

        /** Posts what was held as one calm summary. */
        fun flush(ctx: Context, why: String) {
            val s = ctx.hb.store
            val o = runCatching { JSONObject(s.text("held")) }.getOrNull() ?: return
            if (o.length() == 0) return
            val parts = o.keys().asSequence().map { "$it (${o.optInt(it)})" }.toList()
            val n = o.keys().asSequence().sumOf { o.optInt(it) }
            s.saveText("held", "")
            Notifications.post(ctx, Notifications.CH_QUIET, "$why: $n notifications waited", parts.joinToString(", ") + ". Open the apps when you're ready.")
        }

        /** Called by the service every minute: digest times, and when holding stops. */
        fun tick(ctx: Context) {
            val s = ctx.hb.store
            if (s.text("held").isEmpty()) return
            val now = LocalDateTime.now()
            val slot = "${LocalDate.now()}:${now.hour}"
            if (!GuardState.holdNotifications()) flush(ctx, "Welcome back")
            else if (now.hour in DIGEST_HOURS && GuardState.on("slowfeed") && !GuardState.driving && !(GuardState.on("dmcurfew") && GuardState.bedtimeNow()) && s.text("digestSlot") != slot) {
                s.saveText("digestSlot", slot); flush(ctx, "Your digest")
            }
        }
    }
}
