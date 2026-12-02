// Keeps the player going in the background: a foreground service (type mediaPlayback) with a
// media notification (previous / play-pause / next) and a MediaSession, so the lock screen,
// Bluetooth headsets and Android Auto-style controls reach the player.
// While paused it leaves the foreground (the notification can then be swiped away).
package expo.modules.modplay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder

class PlaybackService : Service() {
  companion object {
    private const val CHANNEL = "modplay.playback"
    private const val ID = 7031
    private const val ACTION = "expo.modules.modplay.ACTION"
    @Volatile private var instance: PlaybackService? = null

    /** starts the service (when playback starts) or updates it */
    fun start(c: Context) {
      val i = Intent(c, PlaybackService::class.java)
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
    }

    /** updates the notification and the session, if the service runs */
    fun refresh(@Suppress("UNUSED_PARAMETER") c: Context) {
      instance?.let { s -> s.handler.post { s.update() } }
    }

    fun stop(c: Context) {
      c.stopService(Intent(c, PlaybackService::class.java))
    }
  }

  private lateinit var session: MediaSession
  private val handler = android.os.Handler(android.os.Looper.getMainLooper())
  private var foreground = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = getSystemService(NotificationManager::class.java)
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW).apply {
        setShowBadge(false)
      })
    }
    session = MediaSession(this, "modplay").apply {
      setCallback(object : MediaSession.Callback() {
        override fun onPlay() = Engine.remote("play")
        override fun onPause() = Engine.remote("pause")
        override fun onSkipToNext() = Engine.remote("next")
        override fun onSkipToPrevious() = Engine.remote("previous")
        override fun onStop() = Engine.remote("pause")
      })
      isActive = true
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    intent?.getStringExtra(ACTION)?.let { Engine.remote(it) }
    update()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    instance = null
    session.isActive = false
    session.release()
    super.onDestroy()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // the app was swiped away while paused: go
    if (Engine.paused) stopSelf()
  }

  /// the picture for the notification and the lock screen: the app icon's feather (tracker
  /// songs have no cover art)
  private val artwork: Bitmap? by lazy { BitmapFactory.decodeResource(resources, R.drawable.modplay_artwork) }

  private fun update() {
    val playing = !Engine.paused
    session.setMetadata(MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, Engine.title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, Engine.artist)
      .apply { artwork?.let { putBitmap(MediaMetadata.METADATA_KEY_ART, it) } }
      .build())
    session.setPlaybackState(PlaybackState.Builder()
      .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS)
      .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, (Engine.seconds() * 1000).toLong(), if (playing) 1f else 0f)
      .build())
    val n = notification(playing)
    if (playing) {
      if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      else startForeground(ID, n)
      foreground = true
    } else {
      if (foreground) {
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH) else @Suppress("DEPRECATION") stopForeground(false)
        foreground = false
      }
      getSystemService(NotificationManager::class.java).notify(ID, n)
    }
  }

  private fun action(cmd: String, req: Int): PendingIntent =
    PendingIntent.getService(this, req, Intent(this, PlaybackService::class.java).putExtra(ACTION, cmd),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  private fun button(icon: Int, label: String, cmd: String, req: Int): Notification.Action =
    Notification.Action.Builder(Icon.createWithResource(this, icon), label, action(cmd, req)).build()

  private fun notification(playing: Boolean): Notification {
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    return b.setSmallIcon(if (playing) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause)
      .setContentTitle(Engine.title.ifEmpty { applicationInfo.loadLabel(packageManager).toString() })
      .setContentText(Engine.artist)
      .apply { artwork?.let { setLargeIcon(it) } }
      .setContentIntent(open)
      .setOngoing(playing)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .addAction(button(android.R.drawable.ic_media_previous, "Previous", "previous", 1))
      .addAction(if (playing) button(android.R.drawable.ic_media_pause, "Pause", "pause", 2)
                 else button(android.R.drawable.ic_media_play, "Play", "play", 3))
      .addAction(button(android.R.drawable.ic_media_next, "Next", "next", 4))
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      .build()
  }
}
