package app.homebase.family

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlinx.coroutines.launch

/** SOS whisper: a Quick Settings tile. One tap sends a silent SOS with the location; the phone itself makes no sound and shows nothing big. */
class WhisperTile : TileService() {
    private var armedAt = 0L

    override fun onStartListening() { qsTile?.apply { label = "Silent SOS"; state = Tile.STATE_INACTIVE; updateTile() } }

    override fun onClick() {
        val now = System.currentTimeMillis()
        if (now - armedAt > 4000) {                                         // two taps, so a pocket can't send it
            armedAt = now
            qsTile?.apply { label = "Tap again to send"; state = Tile.STATE_ACTIVE; updateTile() }
            return
        }
        armedAt = 0
        val s = hb.store
        hb.scope.launch {
            val ok = runCatching { hb.api.send("sos", "Silent SOS: I can't talk right now.", 0, s.lastLat.toDouble().takeIf { it != 0.0 }, s.lastLng.toDouble().takeIf { it != 0.0 }) }.isSuccess
            qsTile?.apply { label = if (ok) "Sent quietly" else "Not sent. Try again"; state = Tile.STATE_INACTIVE; updateTile() }
        }
    }
}
