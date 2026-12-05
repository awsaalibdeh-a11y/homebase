package app.homebase.family

import android.content.Context
import android.content.SharedPreferences

/** The little bit of the phone's memory Homebase needs: who you are, which server, and where the event stream stopped. */
class Store(context: Context) {
    private val p: SharedPreferences = context.applicationContext.getSharedPreferences("homebase", Context.MODE_PRIVATE)

    var server: String
        get() = (p.getString("server", null) ?: BuildConfig.DEFAULT_SERVER).let { if (it.contains("homebase-family.onrender.com")) BuildConfig.DEFAULT_SERVER else it }      // Opal moved to Railway
        set(v) = p.edit().putString("server", v.trim().trimEnd('/')).apply()
    var token: String
        get() = p.getString("token", "") ?: ""
        set(v) = p.edit().putString("token", v).apply()
    var myId: Int
        get() = p.getInt("myId", 0)
        set(v) = p.edit().putInt("myId", v).apply()
    var role: String
        get() = p.getString("role", "") ?: ""
        set(v) = p.edit().putString("role", v).apply()
    var myName: String
        get() = p.getString("myName", "") ?: ""
        set(v) = p.edit().putString("myName", v).apply()
    var familyName: String
        get() = p.getString("familyName", "") ?: ""
        set(v) = p.edit().putString("familyName", v).apply()
    var trackScreen: Boolean                                   // the child's own choice: count my playing and watching time
        get() = p.getBoolean("trackScreen", false)
        set(v) = p.edit().putBoolean("trackScreen", v).apply()
    var screenDay: String
        get() = p.getString("screenDay", "") ?: ""
        set(v) = p.edit().putString("screenDay", v).apply()
    var screenData: String
        get() = p.getString("screenData", "{}") ?: "{}"
        set(v) = p.edit().putString("screenData", v).apply()
    var familyCache: String
        get() = p.getString("familyCache", "") ?: ""
        set(v) = p.edit().putString("familyCache", v).apply()
    var cursor: Int
        get() = p.getInt("cursor", -1)
        set(v) = p.edit().putInt("cursor", v).apply()
    var darkLook: Boolean                                      // Mellow's Dark look is the main one now; White is the other
        get() = p.getBoolean("darkLook", true)
        set(v) = p.edit().putBoolean("darkLook", v).apply()
    var mellowWelcome: Boolean                                 // the one-time welcome popup has been seen
        get() = p.getBoolean("mellowWelcome", false)
        set(v) = p.edit().putBoolean("mellowWelcome", v).apply()
    var linkPrompt: Boolean                                    // the "link Platter and Scout" popup has been answered
        get() = p.getBoolean("linkPrompt", false)
        set(v) = p.edit().putBoolean("linkPrompt", v).apply()
    var askedAge: Boolean                                      // the one-time "when is your birthday?" question was answered or skipped
        get() = p.getBoolean("askedAge", false)
        set(v) = p.edit().putBoolean("askedAge", v).apply()
    var tourDone: Boolean
        get() = p.getBoolean("tourDone", false)
        set(v) = p.edit().putBoolean("tourDone", v).apply()
    var onboarded: Boolean
        get() = p.getBoolean("onboarded", false)
        set(v) = p.edit().putBoolean("onboarded", v).apply()
    var lastSentAt: Long
        get() = p.getLong("lastSentAt", 0L)
        set(v) = p.edit().putLong("lastSentAt", v).apply()
    var lastLat: Float
        get() = p.getFloat("lastLat", 0f)
        set(v) = p.edit().putFloat("lastLat", v).apply()
    var lastLng: Float
        get() = p.getFloat("lastLng", 0f)
        set(v) = p.edit().putFloat("lastLng", v).apply()

    /** Small pieces of text kept on the phone: the offline copies of plans and meals, the outbox, and the private emergency card and notes. */
    fun text(key: String): String = p.getString("t_$key", "") ?: ""
    fun saveText(key: String, v: String) { p.edit().putString("t_$key", v).apply() }

    val signedIn get() = token.isNotEmpty() && myId != 0
    val isParent get() = role == "parent"

    fun signOut() {
        val keepServer = server
        val keepLook = darkLook
        val keepCard = text("emergency")                      // personal things stay on the phone when you leave a family
        val keepNotes = text("notes")
        p.edit().clear().apply()
        server = keepServer
        darkLook = keepLook
        saveText("emergency", keepCard)
        saveText("notes", keepNotes)
    }
}
