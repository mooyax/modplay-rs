//! Tests of the MOD -> WAV renderer (src/mod2wav.rs) and of the pt2wav command built on it.

mod common;

use common::*;
use modplay::{render_mod, write_wav, Engine, EngineConfig, Mod2WavOptions, Module};
use std::path::PathBuf;
use std::process::Command;

fn engine(data: &[u8], rate: u32) -> Engine {
    let cfg = EngineConfig { output_rate: rate, ..EngineConfig::default() };
    let song = Module::load(data, cfg.max_sample_length).expect("load");
    Engine::new(song, cfg)
}

fn render(data: &[u8], opt: Mod2WavOptions) -> Vec<i16> {
    render_mod(&mut engine(data, opt.output_rate), &opt, |_| {})
}

fn seconds(samples: &[i16], rate: u32) -> f64 {
    samples.len() as f64 / 2.0 / rate as f64
}

#[test]
fn renders_the_whole_song_once() {
    let opt = Mod2WavOptions::default();
    let mut ticks = 0;
    let mut last = 0;
    let out = render_mod(&mut engine(LOOP_MOD, opt.output_rate), &opt, |frames| {
        assert!(frames >= last, "progress went back");
        last = frames;
        ticks += 1;
    });
    assert_eq!(out.len() % 2, 0);
    assert_eq!(last, out.len() / 2, "the last progress call is the whole song");
    assert!(ticks > 100, "{ticks} progress calls");
    let secs = seconds(&out, opt.output_rate);
    // the same song plays for about 4.8 s in the real-time player before it loops
    assert!((4.0..6.0).contains(&secs), "{secs} s");
    assert!(peak_i16(&out) > 1000, "silent");
}

#[test]
fn renders_are_the_same_every_time() {
    let opt = Mod2WavOptions::default();
    assert_eq!(render(LOOP_MOD, opt), render(LOOP_MOD, opt));
}

#[test]
fn extra_loops_make_it_longer() {
    let once = render(LOOP_MOD, Mod2WavOptions::default());
    let twice = render(LOOP_MOD, Mod2WavOptions { num_loops: 1, ..Default::default() });
    let ratio = twice.len() as f64 / once.len() as f64;
    assert!((1.7..2.3).contains(&ratio), "one extra loop: {ratio}x as long");
}

#[test]
fn the_rate_sets_the_length() {
    let a = render(LOOP_MOD, Mod2WavOptions { output_rate: 44100, ..Default::default() });
    let b = render(LOOP_MOD, Mod2WavOptions { output_rate: 96000, ..Default::default() });
    let (sa, sb) = (seconds(&a, 44100), seconds(&b, 96000));
    assert!((sa - sb).abs() < 0.05, "{sa} s at 44.1 kHz, {sb} s at 96 kHz");
}

#[test]
fn max_frames_stops_the_render() {
    let out = render(SONG_MOD, Mod2WavOptions { max_frames: 44100, ..Default::default() });
    let frames = out.len() / 2;
    // checked once per tick: at most one tick (20 ms at 125 BPM) more
    assert!((44100..44100 + 2000).contains(&frames), "{frames} frames");
}

#[test]
fn fadeout_fades_the_end() {
    let plain = render(LOOP_MOD, Mod2WavOptions::default());
    let faded = render(LOOP_MOD, Mod2WavOptions { fadeout: true, fadeout_seconds: 2, ..Default::default() });
    assert_eq!(plain.len(), faded.len(), "the fade does not change the length");
    let fade_start = faded.len() - 2 * 44100 * 2;
    // before the fade: untouched
    assert_eq!(plain[..fade_start], faded[..fade_start]);
    // the last 0.1 s is almost silent
    let tail = &faded[faded.len() - 4410 * 2..];
    assert!(peak_i16(tail) * 10 < peak_i16(&plain), "tail {} of {}", peak_i16(tail), peak_i16(&plain));
    // a fade longer than the song fades all of it, without a panic
    let all = render(LOOP_MOD, Mod2WavOptions { fadeout: true, fadeout_seconds: 60, ..Default::default() });
    assert_eq!(all.len(), plain.len());
}

#[test]
fn the_engine_is_stopped_after_a_render() {
    let opt = Mod2WavOptions::default();
    let mut e = engine(LOOP_MOD, opt.output_rate);
    render_mod(&mut e, &opt, |_| {});
    assert!(!e.rep.song_playing);
    assert!(!e.rep.mod2wav_ongoing);
}

#[test]
fn wav_header() {
    let samples: Vec<i16> = vec![1, -1, 0x1234, -0x1234, i16::MAX, i16::MIN];
    let mut w = Vec::new();
    write_wav(&mut w, &samples, 48000).unwrap();
    assert_eq!(w.len(), 44 + samples.len() * 2);
    let u16_at = |i: usize| u16::from_le_bytes([w[i], w[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes([w[i], w[i + 1], w[i + 2], w[i + 3]]);
    assert_eq!(&w[0..4], b"RIFF");
    assert_eq!(u32_at(4) as usize, w.len() - 8);
    assert_eq!(&w[8..16], b"WAVEfmt ");
    assert_eq!(u32_at(16), 16);
    assert_eq!(u16_at(20), 1, "PCM");
    assert_eq!(u16_at(22), 2, "stereo");
    assert_eq!(u32_at(24), 48000);
    assert_eq!(u32_at(28), 48000 * 4, "bytes per second");
    assert_eq!(u16_at(32), 4, "block align");
    assert_eq!(u16_at(34), 16, "bits");
    assert_eq!(&w[36..40], b"data");
    assert_eq!(u32_at(40) as usize, samples.len() * 2);
    let back: Vec<i16> = w[44..].chunks(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
    assert_eq!(back, samples);
}

#[test]
fn empty_wav() {
    let mut w = Vec::new();
    write_wav(&mut w, &[], 44100).unwrap();
    assert_eq!(w.len(), 44);
}

// ---------------------------------------------------------------------------
// the pt2wav command
// ---------------------------------------------------------------------------

fn pt2wav(args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_pt2wav")).args(args).output().expect("run pt2wav")
}

/// A fresh folder for one test's files
fn tmp(name: &str) -> PathBuf {
    let d = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn pt2wav_writes_the_same_wav_as_the_library() {
    let d = tmp("pt2wav-render");
    let input = d.join("song.mod");
    std::fs::write(&input, LOOP_MOD).unwrap();
    let out = pt2wav(&[input.to_str().unwrap(), "--rate", "48000"]);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    // no output name: next to the input, as .wav
    let wav = std::fs::read(d.join("song.wav")).unwrap();

    let opt = Mod2WavOptions { output_rate: 48000, max_frames: 1800 * 48000, ..Default::default() };
    let mut expected = Vec::new();
    write_wav(&mut expected, &render(LOOP_MOD, opt), 48000).unwrap();
    assert!(wav == expected, "pt2wav's file differs from render_mod + write_wav");
}

#[test]
fn pt2wav_options() {
    let d = tmp("pt2wav-options");
    let input = d.join("song.mod");
    std::fs::write(&input, LOOP_MOD).unwrap();
    let wav = d.join("out.wav");
    let out = pt2wav(&[input.to_str().unwrap(), wav.to_str().unwrap(), "--max-seconds", "1", "--model", "a500", "--stereo", "100", "--vblank"]);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let len = std::fs::metadata(&wav).unwrap().len() as usize;
    let frames = (len - 44) / 4;
    assert!((44100..44100 + 2000).contains(&frames), "--max-seconds 1 wrote {frames} frames");
}

#[test]
fn pt2wav_errors() {
    let d = tmp("pt2wav-errors");
    let help = pt2wav(&["--help"]);
    assert!(help.status.success());
    assert!(String::from_utf8_lossy(&help.stdout).starts_with("usage: pt2wav"));

    let missing = d.join("missing.mod");
    let not_a_mod = d.join("text.mod");
    std::fs::write(&not_a_mod, b"hello").unwrap();
    for args in [
        vec![],
        vec![missing.to_str().unwrap()],
        vec![not_a_mod.to_str().unwrap()],
        vec!["a.mod", "--bogus"],
        vec!["a.mod", "--rate"],
        vec!["a.mod", "--rate", "fast"],
        vec!["a.mod", "--model", "a2000"],
        vec!["a.mod", "b.wav", "c.wav"],
    ] {
        let out = pt2wav(&args);
        assert!(!out.status.success(), "{args:?} succeeded");
        assert!(!out.stderr.is_empty(), "{args:?}: no message");
    }
    assert!(!d.join("text.wav").exists(), "a file was written for bad input");
}
