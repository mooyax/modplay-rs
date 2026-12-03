// The modplay player for the modplay app (iOS): the JavaScript API (`Modplay`), the Rust
// player (modplay_core.h, in ModplayCore.xcframework) and its output through AVAudioEngine.
//
// A music player, so:
// - the audio session is "playback" (plays with the silent switch on, and in the background
//   when the app has UIBackgroundModes "audio"); other apps' sound stops
// - the lock screen / Control Center show the song and the feather picture (MPNowPlayingInfoCenter) and their
//   buttons work (MPRemoteCommandCenter): play / pause here, next / previous go to the app
//   as "onRemote" events
// - a phone call or Siri pauses it (and it resumes when iOS says so); unplugging headphones
//   pauses it
// - pausing fades out over 15 ms (no click); the output itself stops a minute later
import AVFoundation
import ExpoModulesCore
import MediaPlayer
import UIKit

struct MPNowPlaying: Record {
  @Field var title: String = ""
  @Field var artist: String = ""
}

final class MPEngine {
  static let shared = MPEngine()

  /// called on the main thread
  var onEnd: (() -> Void)?
  var onRemote: ((String) -> Void)?

  private var player: OpaquePointer?
  private let lock = NSLock()
  private var engine: AVAudioEngine?
  private(set) var rate: Double = 48000
  private var scratch = [Float](repeating: 0, count: 8192 * 2)

  /// what the app asked for
  private(set) var paused = true
  /// output gain and where it is going (ramps over `rampSeconds`, on the audio thread)
  private var gain: Float = 0
  private var targetGain: Float = 0
  private static let rampSeconds = 0.015
  /// silence before a song starts (a new song, or playing after the output was stopped): the
  /// output path (and Bluetooth earphones) can swallow the first moment of sound, which would
  /// cut the song's first notes. The song does not move during it. Audio thread, under `lock`.
  private var holdFrames = 0
  private static let holdSeconds = 0.3
  /// Bluetooth earphones wake up slower when the output starts again
  private static let holdSecondsBluetooth = 1.0
  /// after a pause the output keeps running (silent) this long before it stops, so a song
  /// started again soon (stop, then pick the next song) is heard from its first note
  private static let idleSeconds = 60.0
  private var pauseGeneration = 0

  private var onBluetooth: Bool {
    AVAudioSession.sharedInstance().currentRoute.outputs.contains {
      [.bluetoothA2DP, .bluetoothLE, .bluetoothHFP].contains($0.portType)
    }
  }
  /// set on the audio thread when the song ended; reported by the timer
  private var endedFlag = false
  private var timer: Timer?
  private var nowPlaying = MPNowPlaying()
  /// the picture for the lock screen / Control Center: the app icon's feather (tracker songs
  /// have no cover art). It is in ModplayArtwork.bundle (the podspec's resource bundle).
  private lazy var artwork: MPMediaItemArtwork? = {
    for b in [Bundle.main, Bundle(for: MPEngine.self)] {
      if let url = b.url(forResource: "ModplayArtwork", withExtension: "bundle"),
         let rb = Bundle(url: url),
         let image = UIImage(named: "artwork", in: rb, compatibleWith: nil) {
        return MPMediaItemArtwork(boundsSize: image.size) { _ in image }
      }
    }
    return nil
  }()
  /// paused by an interruption (resume when it ends, if iOS says so)
  private var interruptedWhilePlaying = false

  private init() {
    let c = NotificationCenter.default
    c.addObserver(self, selector: #selector(configChanged), name: .AVAudioEngineConfigurationChange, object: nil)
    c.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    c.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
  }

  // ---- output ----

  func start() -> Bool {
    if engine != nil { return true }
    let s = AVAudioSession.sharedInstance()
    try? s.setCategory(.playback, mode: .default)
    let e = AVAudioEngine()
    let outFormat = e.outputNode.outputFormat(forBus: 0)
    rate = outFormat.sampleRate > 0 ? outFormat.sampleRate : 48000
    let fmt = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
    let n = AVAudioSourceNode(format: fmt) { [unowned self] _, _, frames, abl -> OSStatus in
      self.render(frames: Int(frames), abl: abl)
      return noErr
    }
    e.attach(n)
    e.connect(n, to: e.mainMixerNode, format: fmt)
    e.prepare()
    engine = e
    setupRemoteCommands()
    DispatchQueue.main.async {
      self.timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.tick() }
    }
    return true
  }

  private func render(frames: Int, abl: UnsafeMutablePointer<AudioBufferList>) {
    let list = UnsafeMutableAudioBufferListPointer(abl)
    guard list.count >= 1, let l = list[0].mData?.assumingMemoryBound(to: Float.self) else { return }
    let r = list.count > 1 ? list[1].mData?.assumingMemoryBound(to: Float.self) ?? l : l
    lock.lock()
    defer { lock.unlock() }
    let step = Float(1.0 / (MPEngine.rampSeconds * rate))
    var done = 0
    scratch.withUnsafeMutableBufferPointer { buf in
      let cap = buf.count / 2
      while done < frames {
        let n = min(cap, frames - done)
        if let p = player, gain > 0 || targetGain > 0 {
          let h = min(n, holdFrames)
          for i in 0..<(h * 2) { buf[i] = 0 }
          holdFrames -= h
          if n > h {
            let got = mp_render(p, buf.baseAddress! + h * 2, UInt32(n - h))
            if got < UInt32(n - h) { endedFlag = true }
          }
        } else {
          for i in 0..<(n * 2) { buf[i] = 0 }
        }
        for i in 0..<n {
          if gain < targetGain { gain = min(targetGain, gain + step) } else if gain > targetGain { gain = max(targetGain, gain - step) }
          l[done + i] = buf[i * 2] * gain
          r[done + i] = buf[i * 2 + 1] * gain
        }
        done += n
      }
    }
  }

  // ---- songs ----

  /// Replaces the song (it starts from the beginning; plays if not paused). Returns the info
  /// JSON, or throws the load error.
  func load(_ data: Data, loop: Bool, stereoSeparation: Int) throws -> String {
    let p = data.withUnsafeBytes { mp_load($0.baseAddress?.assumingMemoryBound(to: UInt8.self), data.count, UInt32(rate), UInt32(max(0, min(100, stereoSeparation)))) }
    guard let p = p else {
      throw Exception(name: "ModplayError", description: String(cString: mp_last_error()))
    }
    mp_set_loop(p, loop ? 1 : 0)
    lock.lock()
    let old = player
    player = p
    endedFlag = false
    holdFrames = max(holdFrames, Int(MPEngine.holdSeconds * rate))
    lock.unlock()
    if let o = old { mp_free(o) }
    return takeString(mp_info_json(p)) ?? "{}"
  }

  func unload() {
    lock.lock()
    let old = player
    player = nil
    lock.unlock()
    if let o = old { mp_free(o) }
  }

  /// Calls `f` with the player, if there is one (the player locks itself).
  func with<T>(_ f: (OpaquePointer) -> T) -> T? {
    lock.lock()
    defer { lock.unlock() }
    guard let p = player else { return nil }
    return f(p)
  }

  // ---- play / pause ----

  func play() {
    guard let e = engine else { return }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
    try? AVAudioSession.sharedInstance().setActive(true)
    if !e.isRunning {
      let hold = onBluetooth ? MPEngine.holdSecondsBluetooth : MPEngine.holdSeconds
      lock.lock(); holdFrames = max(holdFrames, Int(hold * rate)); lock.unlock()
      e.prepare()
      try? e.start()
    }
    paused = false
    interruptedWhilePlaying = false
    lock.lock(); targetGain = 1; lock.unlock()
    updateNowPlaying()
  }

  func pause() {
    paused = true
    lock.lock(); targetGain = 0; lock.unlock()
    updateNowPlaying()
    // the fade-out above stops the sound without a click; the output itself stops a while
    // later (battery; iOS can then suspend the app), unless playing again meanwhile
    pauseGeneration += 1
    let gen = pauseGeneration
    DispatchQueue.main.asyncAfter(deadline: .now() + MPEngine.idleSeconds) {
      if self.paused && gen == self.pauseGeneration { self.engine?.pause() }
    }
  }

  func shutdown() {
    pause()
    timer?.invalidate()
    timer = nil
    engine?.stop()
    engine = nil
    unload()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
  }

  // ---- lock screen ----

  func setNowPlaying(_ n: MPNowPlaying) {
    nowPlaying = n
    updateNowPlaying()
  }

  private func updateNowPlaying() {
    let run = {
      guard !self.nowPlaying.title.isEmpty else {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        return
      }
      let seconds = self.statusSeconds()
      var info: [String: Any] = [
        MPMediaItemPropertyTitle: self.nowPlaying.title,
        MPMediaItemPropertyArtist: self.nowPlaying.artist,
        MPNowPlayingInfoPropertyElapsedPlaybackTime: seconds,
        MPNowPlayingInfoPropertyPlaybackRate: self.paused ? 0.0 : 1.0,
      ]
      if let art = self.artwork { info[MPMediaItemPropertyArtwork] = art }
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
      MPNowPlayingInfoCenter.default().playbackState = self.paused ? .paused : .playing
    }
    if Thread.isMainThread { run() } else { DispatchQueue.main.async(execute: run) }
  }

  private func statusSeconds() -> Double {
    guard let s = with({ takeString(mp_status_json($0)) }) ?? nil,
          let d = s.data(using: .utf8),
          let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return 0 }
    return o["seconds"] as? Double ?? 0
  }

  private func setupRemoteCommands() {
    let c = MPRemoteCommandCenter.shared()
    c.playCommand.addTarget { [weak self] _ in self?.play(); self?.onRemote?("play"); return .success }
    c.pauseCommand.addTarget { [weak self] _ in self?.pause(); self?.onRemote?("pause"); return .success }
    c.togglePlayPauseCommand.addTarget { [weak self] _ in
      guard let s = self else { return .commandFailed }
      if s.paused { s.play(); s.onRemote?("play") } else { s.pause(); s.onRemote?("pause") }
      return .success
    }
    c.nextTrackCommand.addTarget { [weak self] _ in self?.onRemote?("next"); return .success }
    c.previousTrackCommand.addTarget { [weak self] _ in self?.onRemote?("previous"); return .success }
  }

  private var tickCount = 0

  private func tick() {
    lock.lock()
    let ended = endedFlag
    endedFlag = false
    lock.unlock()
    if ended { onEnd?() }
    tickCount += 1
    if tickCount % 4 == 0, !paused { updateNowPlaying() }
  }

  // ---- system events ----

  @objc private func configChanged() {
    DispatchQueue.main.async {
      if let e = self.engine, !e.isRunning, !self.paused {
        e.prepare()
        try? e.start()
      }
    }
  }

  @objc private func interrupted(_ n: Notification) {
    guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
    DispatchQueue.main.async {
      if type == .began {
        if !self.paused {
          self.pause()
          self.interruptedWhilePlaying = true
          self.onRemote?("pause")
        }
      } else {
        let opts = (n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map(AVAudioSession.InterruptionOptions.init) ?? []
        if self.interruptedWhilePlaying, opts.contains(.shouldResume) {
          self.play()
          self.onRemote?("play")
        }
        self.interruptedWhilePlaying = false
      }
    }
  }

  @objc private func routeChanged(_ n: Notification) {
    guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
          AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
    // headphones unplugged: pause, as music players do
    DispatchQueue.main.async {
      if !self.paused {
        self.pause()
        self.onRemote?("pause")
      }
    }
  }
}

private func takeString(_ s: UnsafeMutablePointer<CChar>?) -> String? {
  guard let s = s else { return nil }
  defer { mp_string_free(s) }
  return String(cString: s)
}

private func readFile(_ path: String) throws -> Data {
  let p = path.hasPrefix("file://") ? (URL(string: path)?.path ?? path) : path
  guard let d = FileManager.default.contents(atPath: p) else {
    throw Exception(name: "ModplayError", description: "cannot read \(path)")
  }
  return d
}

// ---- export: a song as an .m4a file ----

/// Writes `data` (a song file) to `dst` as AAC in .m4a: the Rust player renders it
/// (mp_export_*, the song to its end then a fade-out), AVAudioFile encodes it. Runs on the
/// calling (background) thread; the song playing is not touched. Returns the seconds written.
private func exportM4a(_ data: Data, to dst: URL, stereoSeparation: Int, fadeSeconds: Double, maxSeconds: Double, progress: (Int) -> Void) throws -> Double {
  let rate = 44100.0
  let e = data.withUnsafeBytes {
    mp_export_begin($0.baseAddress?.assumingMemoryBound(to: UInt8.self), data.count, UInt32(rate), UInt32(max(0, min(100, stereoSeparation))), Float(fadeSeconds), Float(maxSeconds))
  }
  guard let e = e else {
    throw Exception(name: "ModplayError", description: String(cString: mp_last_error()))
  }
  defer { mp_export_free(e) }
  let total = mp_export_frames(e)
  try? FileManager.default.removeItem(at: dst)
  let settings: [String: Any] = [
    AVFormatIDKey: kAudioFormatMPEG4AAC,
    AVSampleRateKey: rate,
    AVNumberOfChannelsKey: 2,
    AVEncoderBitRateKey: 192_000,
  ]
  let chunk: AVAudioFrameCount = 4096
  // the file is finished when it is released: keep it inside this block
  try autoreleasepool {
    let file = try AVAudioFile(forWriting: dst, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
    guard let pcm = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: chunk),
          let ch = pcm.floatChannelData else {
      throw Exception(name: "ModplayError", description: "cannot make the audio buffer")
    }
    var buf = [Float](repeating: 0, count: Int(chunk) * 2)
    var done: UInt64 = 0
    var lastPct = -1
    while true {
      let n = Int(buf.withUnsafeMutableBufferPointer { mp_export_next(e, $0.baseAddress, UInt32(chunk)) })
      if n == 0 { break }
      for i in 0..<n {
        ch[0][i] = buf[i * 2]
        ch[1][i] = buf[i * 2 + 1]
      }
      pcm.frameLength = AVAudioFrameCount(n)
      try file.write(from: pcm)
      done += UInt64(n)
      let pct = Int(done * 100 / max(1, total))
      if pct != lastPct { lastPct = pct; progress(pct) }
    }
  }
  return Double(total) / rate
}

public class ModplayModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Modplay")
    Events("onEnd", "onRemote", "onExportProgress")

    let E = MPEngine.shared

    OnCreate {
      E.onEnd = { [weak self] in self?.sendEvent("onEnd", [:]) }
      E.onRemote = { [weak self] cmd in self?.sendEvent("onRemote", ["command": cmd]) }
    }

    Function("init") { () -> Bool in E.start() }
    Function("shutdown") { E.shutdown() }
    Function("sampleRate") { () -> Double in E.rate }

    Function("load") { (path: String, loop: Bool, stereoSeparation: Int) throws -> String in
      try E.load(try readFile(path), loop: loop, stereoSeparation: stereoSeparation)
    }
    Function("unload") { E.unload() }
    Function("play") { E.play() }
    Function("pause") { E.pause() }
    Function("isPaused") { () -> Bool in E.paused }
    Function("setLoop") { (on: Bool) in _ = E.with { mp_set_loop($0, on ? 1 : 0) } }
    Function("playFrom") { (order: Int) in _ = E.with { mp_play_from($0, Int32(order)) } }
    Function("status") { () -> String? in E.with { takeString(mp_status_json($0)) } ?? nil }
    Function("rows") { (pattern: Int, first: Int, count: Int, volume: Bool) -> String? in
      E.with { takeString(mp_rows_json($0, Int32(pattern), Int32(first), Int32(count), volume ? 1 : 0)) } ?? nil
    }
    Function("vu") { () -> [Double] in
      E.with { p -> [Double] in
        var v = [Float](repeating: 0, count: 64)
        let n = Int(mp_vu(p, &v, 64))
        return v.prefix(n).map(Double.init)
      } ?? []
    }
    Function("scopes") { (chans: [Int]) -> [Double] in
      E.with { p -> [Double] in
        let c = chans.map { UInt32(max(0, $0)) }
        var out = [Float](repeating: 0, count: c.count * 40)
        _ = mp_scopes(p, c, UInt32(c.count), &out)
        return out.map(Double.init)
      } ?? []
    }
    Function("setMuted") { (ch: Int, on: Bool) in _ = E.with { mp_set_muted($0, UInt32(max(0, ch)), on ? 1 : 0) } }
    Function("isMuted") { (ch: Int) -> Bool in E.with { mp_is_muted($0, UInt32(max(0, ch))) != 0 } ?? false }
    Function("setNowPlaying") { (n: MPNowPlaying) in E.setNowPlaying(n) }

    // the song as an .m4a file (runs off the main thread; "onExportProgress" 0..100)
    AsyncFunction("exportM4a") { (src: String, dst: String, stereoSeparation: Int, fadeSeconds: Double, maxSeconds: Double) throws -> Double in
      let url = dst.hasPrefix("file://") ? (URL(string: dst) ?? URL(fileURLWithPath: dst)) : URL(fileURLWithPath: dst)
      return try exportM4a(try readFile(src), to: url, stereoSeparation: stereoSeparation, fadeSeconds: fadeSeconds, maxSeconds: maxSeconds) { [weak self] pct in
        self?.sendEvent("onExportProgress", ["percent": pct])
      }
    }
  }
}
