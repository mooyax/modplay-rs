// Writing a song to a sound file: the Rust player renders it (mp_export_*, the song to its
// end then a fade-out), Android's AAC encoder (MediaCodec) encodes it, MediaMuxer writes the
// .m4a. Runs on the calling (background) thread; the song playing is not touched.
package expo.modules.modplay

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteOrder

internal object Export {
  const val RATE = 44100
  private const val CHUNK = 2048

  /** Writes `data` (a song file) to `dst` as AAC in .m4a; returns its length in seconds. */
  fun m4a(data: ByteArray, dst: String, stereoSeparation: Int, fadeSeconds: Float, maxSeconds: Float, progress: (Int) -> Unit): Double {
    val e = Native.exportBegin(data, RATE, stereoSeparation.coerceIn(0, 100), fadeSeconds, maxSeconds)
    if (e == 0L) throw ModplayException(Native.lastError())
    try {
      val total = Native.exportFrames(e)
      val fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 2).apply {
        setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        setInteger(MediaFormat.KEY_BIT_RATE, 192_000)
        setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, CHUNK * 4)
      }
      val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
      File(dst).delete()
      val muxer = MediaMuxer(dst, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      var track = -1
      var muxing = false
      try {
        codec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        val info = MediaCodec.BufferInfo()
        val pcm = FloatArray(CHUNK * 2)
        var framesIn = 0L
        var inputDone = false
        var lastPct = -1
        while (true) {
          if (!inputDone) {
            val ix = codec.dequeueInputBuffer(10_000)
            if (ix >= 0) {
              val ib = codec.getInputBuffer(ix)!!
              ib.clear()
              ib.order(ByteOrder.nativeOrder())
              val n = Native.exportNext(e, pcm, minOf(CHUNK, ib.capacity() / 4))
              val pts = framesIn * 1_000_000L / RATE
              if (n <= 0) {
                codec.queueInputBuffer(ix, 0, 0, pts, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                inputDone = true
              } else {
                for (i in 0 until n * 2) ib.putShort((pcm[i] * 32767f).toInt().coerceIn(-32768, 32767).toShort())
                codec.queueInputBuffer(ix, 0, n * 4, pts, 0)
                framesIn += n
                val pct = (framesIn * 100 / maxOf(1L, total)).toInt()
                if (pct != lastPct) { lastPct = pct; progress(pct) }
              }
            }
          }
          val ox = codec.dequeueOutputBuffer(info, 10_000)
          if (ox == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            track = muxer.addTrack(codec.outputFormat)
            muxer.start()
            muxing = true
          } else if (ox >= 0) {
            val ob = codec.getOutputBuffer(ox)!!
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
            if (info.size > 0 && muxing) {
              ob.position(info.offset)
              ob.limit(info.offset + info.size)
              muxer.writeSampleData(track, ob, info)
            }
            codec.releaseOutputBuffer(ox, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
          }
        }
        codec.stop()
      } finally {
        codec.release()
        if (muxing) muxer.stop()
        muxer.release()
      }
      return total.toDouble() / RATE
    } finally {
      Native.exportFree(e)
    }
  }
}
