// The modplay player for the modplay app (Android): the JavaScript API (`Modplay`), the Rust
// player (through JNI, libmodplay_jni.so) and its output through AudioTrack.
//
// A music player, so:
// - playing starts a foreground service (PlaybackService) with a media notification and a
//   MediaSession: it keeps playing in the background, and the notification / lock screen /
//   headset buttons work (play / pause here, next / previous go to the app as "onRemote")
// - it takes the audio focus: another app playing (or a call) pauses it; unplugging
//   headphones pauses it
// - pausing fades out over 15 ms, then the AudioTrack and the render thread stop
package expo.modules.modplay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File

class NowPlaying : Record {
  @Field val title: String = ""
  @Field val artist: String = ""
}

class ModplayException(message: String) : CodedException(message)

class ModplayModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Modplay")
    Events("onEnd", "onRemote", "onExportProgress")

    OnCreate {
      Engine.onEnd = { sendEvent("onEnd", emptyMap<String, Any>()) }
      Engine.onRemote = { cmd -> sendEvent("onRemote", mapOf("command" to cmd)) }
    }

    Function("init") {
      val ctx = appContext.reactContext ?: throw ModplayException("no context")
      Engine.start(ctx.applicationContext)
    }
    Function("shutdown") { Engine.shutdown() }
    Function("sampleRate") { Engine.rate.toDouble() }

    Function("load") { path: String, loop: Boolean, stereoSeparation: Int ->
      Engine.load(read(path), loop, stereoSeparation)
    }
    Function("unload") { Engine.unload() }
    Function("play") { Engine.play() }
    Function("pause") { Engine.pause() }
    Function("isPaused") { Engine.paused }
    Function("setLoop") { on: Boolean -> Engine.with<Unit> { Native.setLoop(it, on) }; Unit }
    Function("playFrom") { order: Int -> Engine.with<Unit> { Native.playFrom(it, order) }; Unit }
    Function("status") { Engine.with<String?> { Native.statusJson(it) } }
    Function("rows") { pattern: Int, first: Int, count: Int, volume: Boolean ->
      Engine.with<String?> { Native.rowsJson(it, pattern, first, count, volume) }
    }
    Function("vu") {
      val levels: List<Double> = Engine.with<List<Double>> { p ->
        val v = FloatArray(64)
        val n = Native.vu(p, v)
        v.take(n).map { x -> x.toDouble() }
      } ?: emptyList()
      levels
    }
    Function("scopes") { chans: List<Int> ->
      val levels: List<Double> = Engine.with<List<Double>> { p ->
        val out = FloatArray(chans.size * 40)
        Native.scopes(p, chans.toIntArray(), out)
        out.map { x -> x.toDouble() }
      } ?: emptyList()
      levels
    }
    Function("setMuted") { ch: Int, on: Boolean -> Engine.with<Unit> { Native.setMuted(it, ch, on) }; Unit }
    Function("isMuted") { ch: Int -> Engine.with<Boolean> { Native.isMuted(it, ch) } ?: false }
    Function("setNowPlaying") { n: NowPlaying -> Engine.setNowPlaying(n.title, n.artist) }

    // the song as an .m4a file (runs off the main thread; "onExportProgress" 0..100)
    AsyncFunction("exportM4a") { src: String, dst: String, stereoSeparation: Int, fadeSeconds: Double, maxSeconds: Double ->
      Export.m4a(read(src), dst.removePrefix("file://"), stereoSeparation, fadeSeconds.toFloat(), maxSeconds.toFloat()) { pct ->
        sendEvent("onExportProgress", mapOf("percent" to pct))
      }
    }
  }

  private fun read(path: String): ByteArray =
    try { File(path.removePrefix("file://")).readBytes() } catch (e: Exception) { throw ModplayException("cannot read $path") }
}

internal object Engine {
  var onEnd: (() -> Unit)? = null
  var onRemote: ((String) -> Unit)? = null

  @Volatile var rate = 48000
    private set
  @Volatile var paused = true
    private set
  var title = ""
    private set
  var artist = ""
    private set

  private lateinit var context: Context
  private val lock = Object()
  private var player = 0L
  private var track: AudioTrack? = null
  private var thread: Thread? = null
  @Volatile private var running = false
  // output gain, ramped on the render thread
  private var gain = 0f
  @Volatile private var targetGain = 0f
  // silence before a song starts (a new song, or playing after the track was stopped): the
  // output path (and Bluetooth earphones) can swallow the first moment of sound, which would
  // cut the song's first notes. The song does not move during it. Under `lock`.
  private var holdFrames = 0
  // frames written while paused (the track stops after IDLE_SECONDS of them); render thread
  private var idleFrames = Long.MAX_VALUE / 2

  private fun onBluetooth(): Boolean {
    val am = context.getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager
    return am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS).any {
      it.type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it.type == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET ||
        it.type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO
    }
  }
  private val holdTotal get() = (HOLD_SECONDS * rate).toInt()
  @Volatile private var endedFlag = false
  private val main = Handler(Looper.getMainLooper())
  private var focusRequest: AudioFocusRequest? = null
  private var resumeOnFocus = false
  private var noisyRegistered = false

  private const val RAMP_SECONDS = 0.015f
  private const val HOLD_SECONDS = 0.3f
  private const val HOLD_SECONDS_BLUETOOTH = 1.0f
  // after a pause the track keeps running (silent) this long before it stops, so a song
  // started again soon (stop, then pick the next song) is heard from its first note
  private const val IDLE_SECONDS = 60f
  private const val FRAMES = 512

  @Synchronized fun start(ctx: Context): Boolean {
    if (running) return true
    context = ctx
    rate = AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC).takeIf { it > 0 } ?: 48000
    val minBytes = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT)
    val t = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build())
      .setAudioFormat(AudioFormat.Builder()
        .setSampleRate(rate)
        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
        .build())
      // a music player: a roomy buffer (no glitches in the background) is better than low latency
      .setBufferSizeInBytes(maxOf(minBytes, FRAMES * 8 * 4))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    track = t
    running = true
    thread = Thread({ renderLoop(t) }, "modplay").apply { start() }
    main.post(ticker)
    return true
  }

  private fun renderLoop(t: AudioTrack) {
    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)
    val buf = FloatArray(FRAMES * 2)
    val step = 1f / (RAMP_SECONDS * rate)
    while (running) {
      if (gain == 0f && targetGain == 0f && idleFrames >= (IDLE_SECONDS * rate).toLong()) {
        // paused, faded out and quiet for a while: stop the track and wait
        try { t.pause() } catch (_: Exception) {}
        synchronized(lock) {
          while (running && targetGain == 0f) lock.wait()
          holdFrames = maxOf(holdFrames, ((if (onBluetooth()) HOLD_SECONDS_BLUETOOTH else HOLD_SECONDS) * rate).toInt())
        }
        idleFrames = 0
        if (!running) break
        try { t.play() } catch (_: Exception) {}
        continue
      }
      synchronized(lock) {
        if (gain == 0f && targetGain == 0f) {
          // paused and faded out, the track still running: silence, the song does not move
          buf.fill(0f)
        } else if (player != 0L && holdFrames >= FRAMES) {
          buf.fill(0f)
          holdFrames -= FRAMES
        } else if (player != 0L) {
          holdFrames = 0
          if (Native.render(player, buf, FRAMES) < FRAMES) endedFlag = true
        } else {
          buf.fill(0f)
        }
      }
      for (i in 0 until FRAMES) {
        val tg = targetGain
        if (gain < tg) gain = minOf(tg, gain + step) else if (gain > tg) gain = maxOf(tg, gain - step)
        buf[i * 2] *= gain
        buf[i * 2 + 1] *= gain
      }
      if (gain == 0f && targetGain == 0f) idleFrames += FRAMES else idleFrames = 0
      t.write(buf, 0, FRAMES * 2, AudioTrack.WRITE_BLOCKING)
    }
  }

  private var ticks = 0
  private val ticker = object : Runnable {
    override fun run() {
      if (!running) return
      if (endedFlag) {
        endedFlag = false
        onEnd?.invoke()
      }
      if (++ticks % 4 == 0 && !paused) PlaybackService.refresh(context)
      main.postDelayed(this, 250)
    }
  }

  fun load(data: ByteArray, loop: Boolean, stereoSeparation: Int): String {
    val p = Native.load(data, rate, stereoSeparation.coerceIn(0, 100))
    if (p == 0L) throw ModplayException(Native.lastError())
    Native.setLoop(p, loop)
    val old: Long
    synchronized(lock) {
      old = player
      player = p
      endedFlag = false
      holdFrames = holdTotal
    }
    if (old != 0L) Native.free(old)
    return Native.infoJson(p) ?: "{}"
  }

  fun unload() {
    val old: Long
    synchronized(lock) {
      old = player
      player = 0L
    }
    if (old != 0L) Native.free(old)
  }

  fun <T> with(f: (Long) -> T): T? = synchronized(lock) { if (player != 0L) f(player) else null }

  fun play() {
    if (!running) return
    requestFocus()
    paused = false
    resumeOnFocus = false
    synchronized(lock) {
      targetGain = 1f
      lock.notifyAll()
    }
    registerNoisy(true)
    PlaybackService.start(context)
  }

  fun pause() {
    paused = true
    targetGain = 0f
    registerNoisy(false)
    if (running) PlaybackService.refresh(context)
  }

  /** from the notification, the lock screen or a headset button */
  fun remote(cmd: String) {
    main.post {
      when (cmd) {
        "play" -> play()
        "pause" -> pause()
        "toggle" -> if (paused) play() else pause()
      }
      onRemote?.invoke(if (cmd == "toggle") (if (paused) "pause" else "play") else cmd)
    }
  }

  fun setNowPlaying(t: String, a: String) {
    title = t
    artist = a
    if (running) PlaybackService.refresh(context)
  }

  /** seconds into the song */
  fun seconds(): Double {
    val s = with { Native.statusJson(it) } ?: return 0.0
    return Regex("\"seconds\":([0-9.]+)").find(s)?.groupValues?.get(1)?.toDoubleOrNull() ?: 0.0
  }

  @Synchronized fun shutdown() {
    if (!running) return
    pause()
    running = false
    synchronized(lock) { lock.notifyAll() }
    thread?.join(500)
    thread = null
    track?.let { try { it.stop() } catch (_: Exception) {}; it.release() }
    track = null
    main.removeCallbacks(ticker)
    abandonFocus()
    PlaybackService.stop(context)
    unload()
  }

  // ---- audio focus and "becoming noisy" ----

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS -> if (!paused) { pause(); onRemote?.invoke("pause") }
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK ->
        if (!paused) { pause(); resumeOnFocus = true; onRemote?.invoke("pause") }
      AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocus && paused) { play(); onRemote?.invoke("play") }
    }
  }

  private fun requestFocus() {
    val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val r = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      .setOnAudioFocusChangeListener(focusListener, main)
      .build().also { focusRequest = it }
    am.requestAudioFocus(r)
  }

  private fun abandonFocus() {
    val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    focusRequest?.let { am.abandonAudioFocusRequest(it) }
  }

  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
      if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && !paused) {
        pause()
        onRemote?.invoke("pause")
      }
    }
  }

  private fun registerNoisy(on: Boolean) {
    if (on == noisyRegistered) return
    noisyRegistered = on
    if (on) {
      val f = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
      if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(noisy, f, Context.RECEIVER_NOT_EXPORTED)
      else context.registerReceiver(noisy, f)
    } else {
      try { context.unregisterReceiver(noisy) } catch (_: Exception) {}
    }
  }
}

/** The C API through JNI (android/src/main/cpp/modplay_jni.c). */
internal object Native {
  init { System.loadLibrary("modplay_jni") }

  @JvmStatic external fun load(data: ByteArray, rate: Int, stereoSeparation: Int): Long
  @JvmStatic external fun lastError(): String
  @JvmStatic external fun free(p: Long)
  @JvmStatic external fun render(p: Long, out: FloatArray, frames: Int): Int
  @JvmStatic external fun setLoop(p: Long, on: Boolean)
  @JvmStatic external fun ended(p: Long): Boolean
  @JvmStatic external fun playFrom(p: Long, order: Int)
  @JvmStatic external fun infoJson(p: Long): String?
  @JvmStatic external fun statusJson(p: Long): String?
  @JvmStatic external fun rowsJson(p: Long, pattern: Int, first: Int, count: Int, volume: Boolean): String?
  @JvmStatic external fun vu(p: Long, out: FloatArray): Int
  @JvmStatic external fun scopes(p: Long, chans: IntArray, out: FloatArray): Int
  @JvmStatic external fun setMuted(p: Long, ch: Int, on: Boolean)
  @JvmStatic external fun isMuted(p: Long, ch: Int): Boolean
  @JvmStatic external fun exportBegin(data: ByteArray, rate: Int, stereoSeparation: Int, fadeSeconds: Float, maxSeconds: Float): Long
  @JvmStatic external fun exportFrames(e: Long): Long
  @JvmStatic external fun exportNext(e: Long, out: FloatArray, frames: Int): Int
  @JvmStatic external fun exportFree(e: Long)
}
