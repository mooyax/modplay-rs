//! Tests of the C API through the same calls a game makes (create, set_repeat_count(-1),
//! read at the device rate, destroy), for IT and XM, plus the rest of the exported functions.
//!
//! testdata/loop-end.{it,xm,mod} are the small generated modules that app/core's tests use
//! (from featheraudio tests/data/make-modules.py); the longer songs come from app/songs
//! (Public Domain, see app/songs/CREDITS.md).

use super::*;
use std::ptr::{null, null_mut};

const RATE: i32 = 48000;

const LOOP_IT: &[u8] = include_bytes!("../testdata/loop-end.it");
const LOOP_XM: &[u8] = include_bytes!("../testdata/loop-end.xm");
const LOOP_MOD: &[u8] = include_bytes!("../testdata/loop-end.mod");
const SONG_IT: &[u8] = include_bytes!("../../../app/songs/82730-sunshine.it");
const SONG_XM: &[u8] = include_bytes!("../../../app/songs/drozerix_-_war_path.xm");

/// IT and XM: the formats the game's music uses
const IT_XM: [(&str, &[u8]); 4] = [("loop-end.it", LOOP_IT), ("loop-end.xm", LOOP_XM), ("sunshine.it", SONG_IT), ("war_path.xm", SONG_XM)];

/// Loads like the game's native module does: create_from_memory2 with all the optional
/// arguments null, then repeat forever.
fn open(data: &[u8]) -> *mut openmpt_module {
    let m = try_open(data).unwrap_or_else(|e| panic!("load failed with error {e}"));
    assert_eq!(unsafe { openmpt_module_set_repeat_count(m, -1) }, 1);
    m
}

fn try_open(data: &[u8]) -> Result<*mut openmpt_module, c_int> {
    let mut error: c_int = -1;
    let m = unsafe { openmpt_module_create_from_memory2(data.as_ptr() as *const c_void, data.len(), None, null_mut(), None, null_mut(), &mut error, null_mut(), null()) };
    if m.is_null() {
        Err(error)
    } else {
        assert_eq!(error, OPENMPT_ERROR_OK);
        Ok(m)
    }
}

/// Renders `frames` interleaved stereo frames at `rate`.
fn read(m: *mut openmpt_module, rate: i32, frames: usize) -> Vec<f32> {
    let mut buf = vec![f32::NAN; frames * 2];
    let n = unsafe { openmpt_module_read_interleaved_float_stereo(m, rate, frames, buf.as_mut_ptr()) };
    assert_eq!(n, frames, "short read");
    buf
}

fn peak(buf: &[f32]) -> f32 {
    assert!(buf.iter().all(|x| x.is_finite()), "NaN or infinity in the output");
    buf.iter().fold(0.0, |m, x| m.max(x.abs()))
}

#[test]
fn it_and_xm_load_and_play() {
    for (name, data) in IT_XM {
        let m = open(data);
        assert!(unsafe { openmpt_module_get_num_channels(m) } > 0, "{name}: no channels");
        // a couple of seconds in game-sized blocks
        let mut loudest = 0f32;
        for _ in 0..(2 * RATE as usize / 1024) {
            loudest = loudest.max(peak(&read(m, RATE, 1024)));
        }
        assert!(loudest > 0.01, "{name}: silent");
        assert!(loudest <= 1.0, "{name}: clipping at {loudest}");
        let secs = unsafe { openmpt_module_get_position_seconds(m) };
        assert!((secs - 2.0).abs() < 0.1, "{name}: position {secs} s after 2 s");
        unsafe { openmpt_module_destroy(m) };
    }
}

#[test]
fn songs_loop_forever() {
    // loop-end.it is about 4.8 s long and loop-end.xm about 4.3 s: play six times that
    for (name, data) in [("loop-end.it", LOOP_IT), ("loop-end.xm", LOOP_XM)] {
        let m = open(data);
        assert_eq!(unsafe { openmpt_module_get_repeat_count(m) }, -1);
        let mut restarts = 0;
        let mut last_order = 0;
        for i in 0..300 {
            // every block is full length: the song never ends
            let p = peak(&read(m, RATE, 4800));
            let order = unsafe { openmpt_module_get_current_order(m) };
            if order < last_order {
                restarts += 1;
            }
            last_order = order;
            // still sounding at the end, long after the first pass
            if i >= 290 {
                assert!(p > 0.01, "{name}: silent at {} s", i as f32 / 10.0);
            }
        }
        assert!(restarts >= 5, "{name}: went back to the start only {restarts} times in 30 s");
        unsafe { openmpt_module_destroy(m) };
    }
}

#[test]
fn same_data_same_output() {
    // rendering is deterministic, and the module keeps its own copy of the data
    for (name, data) in IT_XM {
        let mut copy = data.to_vec();
        let a = open(&copy);
        copy.fill(0);
        drop(copy);
        let b = open(data);
        for _ in 0..20 {
            assert_eq!(read(a, RATE, 2400), read(b, RATE, 2400), "{name}");
        }
        unsafe {
            openmpt_module_destroy(a);
            openmpt_module_destroy(b);
        }
    }
}

#[test]
fn read_functions_agree() {
    // the planar, interleaved, float and 16-bit reads all give the same samples
    for (name, data) in IT_XM {
        let (a, b, c, d) = (open(data), open(data), open(data), open(data));
        let n = 1500;
        for _ in 0..10 {
            let inter = read(a, RATE, n);
            let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
            assert_eq!(unsafe { openmpt_module_read_float_stereo(b, RATE, n, l.as_mut_ptr(), r.as_mut_ptr()) }, n);
            let (mut li, mut ri) = (vec![0i16; n], vec![0i16; n]);
            assert_eq!(unsafe { openmpt_module_read_stereo(c, RATE, n, li.as_mut_ptr(), ri.as_mut_ptr()) }, n);
            let mut i16s = vec![0i16; n * 2];
            assert_eq!(unsafe { openmpt_module_read_interleaved_stereo(d, RATE, n, i16s.as_mut_ptr()) }, n);
            for i in 0..n {
                assert_eq!((l[i], r[i]), (inter[i * 2], inter[i * 2 + 1]), "{name}: float frame {i}");
                let want = (to_i16(inter[i * 2]), to_i16(inter[i * 2 + 1]));
                assert_eq!((li[i], ri[i]), want, "{name}: planar 16-bit frame {i}");
                assert_eq!((i16s[i * 2], i16s[i * 2 + 1]), want, "{name}: interleaved 16-bit frame {i}");
            }
        }
        unsafe {
            for m in [a, b, c, d] {
                openmpt_module_destroy(m);
            }
        }
    }
}

#[test]
fn sample_rate_change_keeps_playing() {
    // a device can change its output rate (for example a Bluetooth headset): playback
    // goes on from the same song position at the new rate
    for (name, data) in [("loop-end.it", LOOP_IT), ("loop-end.xm", LOOP_XM)] {
        let m = open(data);
        for _ in 0..30 {
            read(m, RATE, 4800);
        }
        let order = unsafe { openmpt_module_get_current_order(m) };
        assert_eq!(order, 1, "{name}: expected the second order after 3 s");
        let mut loudest = 0f32;
        for _ in 0..10 {
            loudest = loudest.max(peak(&read(m, 44100, 4410)));
        }
        assert!(loudest > 0.01, "{name}: silent at 44100 Hz");
        assert!(unsafe { openmpt_module_get_current_order(m) } >= order, "{name}: went back to the start");
        unsafe { openmpt_module_destroy(m) };
    }
}

#[test]
fn set_position_jumps_to_the_order() {
    for (name, data) in [("loop-end.it", LOOP_IT), ("loop-end.xm", LOOP_XM)] {
        let m = open(data);
        read(m, RATE, 4800);
        unsafe { openmpt_module_set_position_order_row(m, 1, 0) };
        assert_eq!(unsafe { openmpt_module_get_current_order(m) }, 1, "{name}");
        assert_eq!(unsafe { openmpt_module_get_current_row(m) }, 0, "{name}");
        assert!(peak(&read(m, RATE, 4800)) > 0.01, "{name}: silent after the jump");
        assert_eq!(unsafe { openmpt_module_get_current_order(m) }, 1, "{name}");
        unsafe { openmpt_module_destroy(m) };
    }
}

#[test]
fn muting_every_channel_gives_silence() {
    for (name, data) in IT_XM {
        let m = open(data);
        read(m, RATE, 4800);
        let channels = unsafe { openmpt_module_get_num_channels(m) };
        for ch in 0..channels {
            assert_eq!(unsafe { ahmod_set_channel_mute(m, ch, 1) }, 1);
        }
        assert_eq!(unsafe { ahmod_set_channel_mute(m, -1, 1) }, 0, "{name}: negative channel accepted");
        read(m, RATE, 480); // room for a short fade-out
        assert_eq!(peak(&read(m, RATE, 9600)), 0.0, "{name}: sound with every channel muted");
        for ch in 0..channels {
            unsafe { ahmod_set_channel_mute(m, ch, 0) };
        }
        let mut loudest = 0f32;
        for _ in 0..20 {
            loudest = loudest.max(peak(&read(m, RATE, 4800)));
        }
        assert!(loudest > 0.01, "{name}: still silent after unmuting");
        unsafe { openmpt_module_destroy(m) };
    }
}

#[test]
fn bad_data_is_rejected() {
    let sentinel = c"x".as_ptr();
    let mut error: c_int = -1;
    let mut message = sentinel;
    // no data
    let m = unsafe { openmpt_module_create_from_memory2(null(), 0, None, null_mut(), None, null_mut(), &mut error, &mut message, null()) };
    assert!(m.is_null());
    assert_eq!(error, OPENMPT_ERROR_INVALID_ARGUMENT);
    assert!(message.is_null());
    // IT and XM files cut off inside their headers, and (without the ProTracker engine) data
    // that is not a module. With the ProTracker engine, unrecognised data is tried as a
    // 15-sample Soundtracker MOD, which has no ID to check, so junk of a few KB can load as a
    // (silent) MOD.
    let junk = vec![0x5au8; 4096];
    let mut bad: Vec<&[u8]> = vec![&b"IMPM"[..], &LOOP_IT[..100], &SONG_IT[..150], &LOOP_XM[..50], &SONG_XM[..60]];
    if cfg!(not(feature = "protracker")) {
        bad.push(&junk);
    }
    for data in bad {
        error = -1;
        message = sentinel;
        let m = unsafe { openmpt_module_create_from_memory2(data.as_ptr() as *const c_void, data.len(), None, null_mut(), None, null_mut(), &mut error, &mut message, null()) };
        assert!(m.is_null(), "{} bytes accepted", data.len());
        assert_eq!(error, OPENMPT_ERROR_GENERAL);
        assert!(message.is_null());
    }
    // the older entry point, without error outputs
    assert!(unsafe { openmpt_module_create_from_memory(b"IMPM".as_ptr() as *const c_void, 4, None, null_mut(), null()) }.is_null());
    let m = unsafe { openmpt_module_create_from_memory(LOOP_XM.as_ptr() as *const c_void, LOOP_XM.len(), None, null_mut(), null()) };
    assert!(!m.is_null());
    unsafe { openmpt_module_destroy(m) };
}

#[test]
fn cut_off_files_are_refused_or_play_safely() {
    // a damaged or partly written file must never crash the game: the loaders accept a file
    // cut off after its header (like libopenmpt), and such a module must still render
    fn check(name: &str, data: &[u8], cut: usize) {
        let Ok(m) = try_open(&data[..cut]) else { return };
        let buf = read(m, RATE, 4800);
        assert!(buf.iter().all(|x| x.is_finite()), "{name} cut at {cut}: NaN or infinity");
        assert!(!unsafe { &*m }.broken, "{name} cut at {cut}: the engine panicked");
        unsafe { openmpt_module_destroy(m) };
    }
    for (name, data) in [("loop-end.it", LOOP_IT), ("loop-end.xm", LOOP_XM)] {
        for cut in 1..data.len() {
            check(name, data, cut);
        }
    }
    for (name, data) in [("sunshine.it", SONG_IT), ("war_path.xm", SONG_XM)] {
        for cut in (1..data.len()).step_by(data.len() / 97) {
            check(name, data, cut);
        }
    }
}

/// An engine that panics as soon as it has to play (an index out of bounds, the likeliest bug)
struct PanicPlayer(Vec<f32>);

impl Player for PanicPlayer {
    fn render(&mut self, _: &mut [i16]) {
        unreachable!()
    }
    fn render_f32(&mut self, out: &mut [f32]) {
        out.fill(1.0);
        out[0] = self.0[out.len()];
    }
    fn is_protracker(&self) -> bool {
        false
    }
    fn status(&self) -> modplay::player::Status {
        Default::default()
    }
    fn play_from(&mut self, _: i32) {}
    fn stop(&mut self) {}
    fn set_muted(&mut self, _: usize, _: bool) {}
    fn is_muted(&self, _: usize) -> bool {
        false
    }
    // not used by the C API
    fn timing_text(&self) -> String {
        unreachable!()
    }
    fn format_name(&self) -> &str {
        unreachable!()
    }
    fn title(&self) -> String {
        unreachable!()
    }
    fn num_channels(&self) -> usize {
        unreachable!()
    }
    fn num_orders(&self) -> i32 {
        unreachable!()
    }
    fn num_samples(&self) -> i32 {
        unreachable!()
    }
    fn sample_info(&self, _: i32) -> modplay::player::SampleInfo {
        unreachable!()
    }
    fn file_size(&self) -> usize {
        unreachable!()
    }
    fn has_volume_column(&self) -> bool {
        unreachable!()
    }
    fn num_rows(&self, _: i32) -> i32 {
        unreachable!()
    }
    fn order_pattern(&self, _: i32) -> Option<i32> {
        unreachable!()
    }
    fn cell(&self, _: i32, _: i32, _: usize, _: modplay::player::CellView) -> modplay::player::Cell {
        unreachable!()
    }
    fn vu(&self, _: usize) -> modplay::player::VuState {
        unreachable!()
    }
    fn scope(&self, _: usize) -> Option<modplay::player::ScopeData> {
        unreachable!()
    }
}

#[test]
fn a_panic_in_an_engine_gives_silence() {
    // the game must go on when a song hits a bug in an engine. This needs a build in which
    // panics unwind: in one that aborts instead, the test program itself stops here.
    let m = open(LOOP_IT);
    unsafe { (*m).player = Some(Box::new(PanicPlayer(Vec::new()))) };
    assert_eq!(peak(&read(m, RATE, 1024)), 0.0, "not silent");
    assert!(unsafe { &*m }.broken);
    // from then on nothing is played, and other songs are not affected
    let mut f = [0f32; 64];
    assert_eq!(unsafe { openmpt_module_read_interleaved_float_stereo(m, RATE, 32, f.as_mut_ptr()) }, 0);
    unsafe { openmpt_module_destroy(m) };
    let m = open(LOOP_XM);
    assert!((0..10).any(|_| peak(&read(m, RATE, 4800)) > 0.01), "the next song is silent");
    unsafe { openmpt_module_destroy(m) };
}

#[test]
fn null_and_empty_arguments_are_safe() {
    let mut f = vec![0f32; 64];
    let mut s = vec![0i16; 64];
    unsafe {
        let none = null_mut();
        assert_eq!(openmpt_module_read_interleaved_float_stereo(none, RATE, 32, f.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_read_float_stereo(none, RATE, 32, f.as_mut_ptr(), f.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_read_stereo(none, RATE, 32, s.as_mut_ptr(), s.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_read_interleaved_stereo(none, RATE, 32, s.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_set_repeat_count(none, -1), 0);
        assert_eq!(openmpt_module_get_repeat_count(none), 0);
        assert_eq!(openmpt_module_get_position_seconds(none), 0.0);
        assert_eq!(openmpt_module_get_current_order(none), 0);
        assert_eq!(openmpt_module_get_current_row(none), 0);
        assert_eq!(openmpt_module_get_num_channels(none), 0);
        assert_eq!(openmpt_module_set_position_order_row(none, 1, 0), 0.0);
        assert_eq!(ahmod_set_channel_mute(none, 0, 1), 0);
        openmpt_module_destroy(none);

        let m = open(LOOP_IT);
        // no buffer, no frames or no usable rate: nothing is written
        assert_eq!(openmpt_module_read_interleaved_float_stereo(m, RATE, 32, null_mut()), 0);
        assert_eq!(openmpt_module_read_float_stereo(m, RATE, 32, f.as_mut_ptr(), null_mut()), 0);
        assert_eq!(openmpt_module_read_interleaved_float_stereo(m, RATE, 0, f.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_read_interleaved_float_stereo(m, 0, 32, f.as_mut_ptr()), 0);
        assert_eq!(openmpt_module_read_interleaved_float_stereo(m, -48000, 32, f.as_mut_ptr()), 0);
        // and the module still plays afterwards
        assert_eq!(openmpt_module_read_interleaved_float_stereo(m, RATE, 32, f.as_mut_ptr()), 32);
        openmpt_module_destroy(m);
    }
}

#[test]
fn repeat_count_is_stored() {
    let m = open(LOOP_XM);
    for n in [0, 3, -1] {
        assert_eq!(unsafe { openmpt_module_set_repeat_count(m, n) }, 1);
        assert_eq!(unsafe { openmpt_module_get_repeat_count(m) }, n);
    }
    unsafe { openmpt_module_destroy(m) };
}

#[test]
fn reports_libopenmpt_0_8() {
    assert_eq!(openmpt_get_library_version(), 0x0008_0000);
}

#[cfg(feature = "protracker")]
#[test]
fn mod_plays_with_the_protracker_engine() {
    let m = open(LOOP_MOD);
    let mut loudest = 0f32;
    for _ in 0..10 {
        loudest = loudest.max(peak(&read(m, RATE, 4800)));
    }
    assert!(loudest > 0.01, "silent");
    unsafe { openmpt_module_destroy(m) };
}

#[cfg(not(feature = "protracker"))]
#[test]
fn mod_is_refused_without_the_protracker_engine() {
    assert_eq!(try_open(LOOP_MOD).err(), Some(OPENMPT_ERROR_GENERAL));
}
