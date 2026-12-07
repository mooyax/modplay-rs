//! C API of the modplay player for the mobile app (app/modules/modplay): one loaded song,
//! rendered by the audio thread, inspected by the app (song info, pattern rows, position,
//! VU meters, channel mutes). Header: include/modplay_core.h.
//!
//! Every function takes the lock of its player, so the audio thread (mp_render) and the app
//! can call them from different threads. Strings are returned as UTF-8 JSON, freed with
//! mp_string_free.
use modplay::player::{self, CellView, Player, VuState, DOT};
use std::cell::RefCell;
use std::ffi::{c_char, CString};
use std::sync::Mutex;

pub struct MpPlayer {
    inner: Mutex<State>,
}

struct State {
    p: Box<dyn Player>,
    rate: u32,
    stop_at_end: bool,
    /// VU meter levels 0..1 (decaying for the ProTracker engine's trigger events)
    vu: Vec<f32>,
    vu_counter: Vec<u32>,
    /// frames rendered since the last mp_vu
    frames_since_vu: u64,
    /// what each instrument is guessed to be (index = instrument number), see kinds.rs
    kinds: Vec<kinds::Guess>,
}

thread_local! {
    static LAST_ERROR: RefCell<CString> = RefCell::new(CString::default());
}

fn set_error(e: &str) {
    LAST_ERROR.with(|l| *l.borrow_mut() = CString::new(e.replace('\0', " ")).unwrap_or_default());
}

fn state<'a>(p: *const MpPlayer) -> Option<std::sync::MutexGuard<'a, State>> {
    if p.is_null() {
        return None;
    }
    let p = unsafe { &*p };
    Some(p.inner.lock().unwrap_or_else(|e| e.into_inner()))
}

fn to_c(s: String) -> *mut c_char {
    CString::new(s.replace('\0', " "))
        .map(CString::into_raw)
        .unwrap_or(std::ptr::null_mut())
}

/// JSON string literal
fn js(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

/// Module texts are 8-bit (mostly CP437 / Latin-1): keep ASCII, show the rest as Latin-1
fn text(s: &str) -> String {
    s.trim_end_matches(['\0', ' '])
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

/// A pattern cell as display text: the player's font chars as ASCII ('.' for empty fields)
fn cell_text(c: &[u8; 8]) -> String {
    c.iter()
        .map(|&b| {
            if b == DOT {
                '.'
            } else if (0x20..0x7f).contains(&b) {
                b as char
            } else {
                ' '
            }
        })
        .collect()
}

/// Loads a song (MOD, IT, S3M, XM) for output at `rate` Hz. `stereo_separation` 0..100 (%)
/// is used by the ProTracker engine (MOD). The song starts playing from the beginning,
/// looping until mp_set_loop(p, 0). Returns NULL on failure (see mp_last_error).
#[no_mangle]
pub unsafe extern "C" fn mp_load(
    data: *const u8,
    len: usize,
    rate: u32,
    stereo_separation: u32,
) -> *mut MpPlayer {
    if data.is_null() || len == 0 {
        set_error("no data");
        return std::ptr::null_mut();
    }
    let bytes = std::slice::from_raw_parts(data, len);
    let rate = if rate == 0 { 48000 } else { rate };
    match player::load_any(bytes, rate, stereo_separation.min(100) as u8) {
        Ok(mut p) => {
            p.play_from(0);
            let n = p.num_channels();
            let kinds = kinds::classify(p.as_ref());
            Box::into_raw(Box::new(MpPlayer {
                inner: Mutex::new(State {
                    p,
                    rate,
                    stop_at_end: false,
                    vu: vec![0.0; n],
                    vu_counter: vec![0; n],
                    frames_since_vu: 0,
                    kinds,
                }),
            }))
        }
        Err(e) => {
            set_error(&e);
            std::ptr::null_mut()
        }
    }
}

/// The last error of mp_load on this thread (valid until the next call on this thread).
#[no_mangle]
pub extern "C" fn mp_last_error() -> *const c_char {
    LAST_ERROR.with(|l| l.borrow().as_ptr())
}

#[no_mangle]
pub unsafe extern "C" fn mp_free(p: *mut MpPlayer) {
    if !p.is_null() {
        drop(Box::from_raw(p));
    }
}

#[no_mangle]
pub unsafe extern "C" fn mp_string_free(s: *mut c_char) {
    if !s.is_null() {
        drop(CString::from_raw(s));
    }
}

/// Renders `frames` frames of interleaved stereo float (-1..1) into `out`. Returns the frames
/// before the end of the song: all of them, unless the song ended (mp_set_loop off) here or
/// earlier; after the end, the notes still sounding go on.
#[no_mangle]
pub unsafe extern "C" fn mp_render(p: *const MpPlayer, out: *mut f32, frames: u32) -> u32 {
    if out.is_null() {
        return 0;
    }
    let out = std::slice::from_raw_parts_mut(out, frames as usize * 2);
    let Some(mut s) = state(p) else {
        out.fill(0.0);
        return 0;
    };
    let was_ended = s.p.ended();
    s.p.render_f32(out);
    for x in out.iter_mut() {
        *x = x.clamp(-1.0, 1.0);
    }
    s.frames_since_vu += frames as u64;
    // a song that ends inside this block counts the whole block (the app only needs to
    // know roughly when it ended)
    if was_ended {
        0
    } else {
        frames
    }
}

/// Loop the song (on, the default) or stop at its end (off: mp_ended then tells).
#[no_mangle]
pub unsafe extern "C" fn mp_set_loop(p: *const MpPlayer, on: i32) {
    if let Some(mut s) = state(p) {
        s.stop_at_end = on == 0;
        let stop = s.stop_at_end;
        s.p.set_stop_at_end(stop);
    }
}

/// 1 once the song has ended (with mp_set_loop off).
#[no_mangle]
pub unsafe extern "C" fn mp_ended(p: *const MpPlayer) -> i32 {
    state(p).map(|s| s.p.ended() as i32).unwrap_or(1)
}

/// Plays from the song position `order` (0 = the beginning).
#[no_mangle]
pub unsafe extern "C" fn mp_play_from(p: *const MpPlayer, order: i32) {
    if let Some(mut s) = state(p) {
        s.p.play_from(order.max(0));
        if s.stop_at_end {
            // forget the rows played so far
            s.p.set_stop_at_end(false);
            s.p.set_stop_at_end(true);
        }
    }
}

/// The channels that get a note somewhere in the song (in the patterns the order list
/// plays), in order: the others never sound and can be left out of a display.
fn used_channels(pl: &dyn Player) -> Vec<usize> {
    let nch = pl.num_channels();
    let mut used = vec![false; nch];
    let mut seen = std::collections::HashSet::new();
    for o in 0..pl.num_orders() {
        let Some(pat) = pl.order_pattern(o) else {
            continue;
        };
        if !seen.insert(pat) {
            continue;
        }
        for r in 0..pl.num_rows(pat) {
            for (ch, u) in used.iter_mut().enumerate() {
                if !*u {
                    // a note: "C-3", "C#4" ... (not "---", "===", "^^^", dots)
                    let c = pl.cell(pat, r, ch, CellView::Effect);
                    *u = (b'A'..=b'G').contains(&c[0]);
                }
            }
        }
    }
    (0..nch).filter(|&c| used[c]).collect()
}

/// Song info as JSON: {"title", "format", "timing", "channels", "orders": [pattern or -1],
/// "samples": [name], "kinds": [kind], "kindConfidence": [0..1], "usedChannels": [channel],
/// "volumeColumn", "protracker", "fileSize", "rate"}. "kinds" has one entry per sample /
/// instrument: "drums", "bass", "lead", "pad" or "other" (also for unused ones).
#[no_mangle]
pub unsafe extern "C" fn mp_info_json(p: *const MpPlayer) -> *mut c_char {
    let Some(s) = state(p) else {
        return std::ptr::null_mut();
    };
    let pl = &s.p;
    let orders: Vec<String> = (0..pl.num_orders())
        .map(|o| pl.order_pattern(o).unwrap_or(-1).to_string())
        .collect();
    let samples: Vec<String> = (0..pl.num_samples())
        .map(|i| js(&text(&pl.sample_info(i).name)))
        .collect();
    let used: Vec<String> = used_channels(pl.as_ref())
        .iter()
        .map(|c| c.to_string())
        .collect();
    let guess = |i: i32| s.kinds.get(i as usize + 1).copied();
    let kinds: Vec<String> = (0..pl.num_samples())
        .map(|i| js(guess(i).map_or("other", |g| g.kind.name())))
        .collect();
    let conf: Vec<String> = (0..pl.num_samples())
        .map(|i| format!("{:.2}", guess(i).map_or(0.0, |g| g.confidence)))
        .collect();
    to_c(format!(
        "{{\"title\":{},\"format\":{},\"timing\":{},\"channels\":{},\"orders\":[{}],\"samples\":[{}],\"kinds\":[{}],\"kindConfidence\":[{}],\"usedChannels\":[{}],\"volumeColumn\":{},\"protracker\":{},\"fileSize\":{},\"rate\":{}}}",
        js(&text(&pl.title())),
        js(pl.format_name()),
        js(&pl.timing_text()),
        pl.num_channels(),
        orders.join(","),
        samples.join(","),
        kinds.join(","),
        conf.join(","),
        used.join(","),
        pl.has_volume_column(),
        pl.is_protracker(),
        pl.file_size(),
        s.rate
    ))
}

/// Playback position as JSON: {"playing", "order", "pattern", "row", "rows", "speed", "bpm",
/// "seconds", "ended"}.
#[no_mangle]
pub unsafe extern "C" fn mp_status_json(p: *const MpPlayer) -> *mut c_char {
    let Some(s) = state(p) else {
        return std::ptr::null_mut();
    };
    let st = s.p.status();
    to_c(format!(
        "{{\"playing\":{},\"order\":{},\"pattern\":{},\"row\":{},\"rows\":{},\"speed\":{},\"bpm\":{},\"seconds\":{:.3},\"ended\":{}}}",
        st.playing,
        st.order,
        st.pattern,
        st.row,
        st.num_rows,
        st.speed,
        st.bpm,
        st.seconds,
        s.p.ended()
    ))
}

/// Pattern rows as JSON: an array of `count` rows from `first_row` (rows outside the pattern
/// are left out), each an array of one 8-character cell text per channel
/// ("C-3 01 A0F"-style: note, instrument, then the effect, or the volume column with
/// `volume_view` = 1).
#[no_mangle]
pub unsafe extern "C" fn mp_rows_json(
    p: *const MpPlayer,
    pattern: i32,
    first_row: i32,
    count: i32,
    volume_view: i32,
) -> *mut c_char {
    let Some(s) = state(p) else {
        return std::ptr::null_mut();
    };
    let pl = &s.p;
    let view = if volume_view != 0 && pl.has_volume_column() {
        CellView::Volume
    } else {
        CellView::Effect
    };
    let rows = pl.num_rows(pattern).max(0);
    let from = first_row.max(0);
    let to = first_row.saturating_add(count.max(0)).min(rows);
    let nch = pl.num_channels();
    let mut o = String::from("[");
    for r in from..to {
        if r > from {
            o.push(',');
        }
        o.push('[');
        for ch in 0..nch {
            if ch > 0 {
                o.push(',');
            }
            o.push_str(&js(&cell_text(&pl.cell(pattern, r, ch, view))));
        }
        o.push(']');
    }
    o.push(']');
    to_c(o)
}

/// VU meter levels 0..1 for up to `n` channels into `out`; returns the channels written.
#[no_mangle]
pub unsafe extern "C" fn mp_vu(p: *const MpPlayer, out: *mut f32, n: u32) -> u32 {
    if out.is_null() {
        return 0;
    }
    let Some(mut s) = state(p) else { return 0 };
    let nch = s.p.num_channels().min(n as usize).min(s.vu.len());
    // trigger-style meters fall from full height in about 0.4 s
    let fall = (s.frames_since_vu as f32 / s.rate as f32) / 0.4;
    s.frames_since_vu = 0;
    let out = std::slice::from_raw_parts_mut(out, nch);
    for ch in 0..nch {
        let level = match s.p.vu(ch) {
            VuState::Level(l) => l as f32 / 48.0,
            VuState::Trigger(counter, h) => {
                if counter != s.vu_counter[ch] {
                    s.vu_counter[ch] = counter;
                    s.vu[ch] = h as f32 / 48.0;
                } else {
                    s.vu[ch] = (s.vu[ch] - fall).max(0.0);
                }
                s.vu[ch]
            }
        };
        out[ch] = level.clamp(0.0, 1.0);
    }
    nch as u32
}

/// Waveforms for display ("scopes"): for each of the `n` channels in `chans`, 40 points
/// (-1..1) of the sample the channel is playing, scaled by its volume, into `out`
/// (40 * n floats). A silent channel, or one the engine has no scope for, is flat.
/// Returns the channels written.
#[no_mangle]
pub unsafe extern "C" fn mp_scopes(
    p: *const MpPlayer,
    chans: *const u32,
    n: u32,
    out: *mut f32,
) -> u32 {
    if chans.is_null() || out.is_null() {
        return 0;
    }
    let Some(s) = state(p) else { return 0 };
    let chans = std::slice::from_raw_parts(chans, n as usize);
    let out = std::slice::from_raw_parts_mut(out, n as usize * SCOPE_POINTS);
    for (k, &ch) in chans.iter().enumerate() {
        let dst = &mut out[k * SCOPE_POINTS..(k + 1) * SCOPE_POINTS];
        match s.p.scope(ch as usize) {
            Some(sc) => {
                let g = sc.volume.min(64) as f32 / 64.0 / 128.0;
                for (d, &x) in dst.iter_mut().zip(sc.samples.iter()) {
                    *d = x as f32 * g;
                }
            }
            None => dst.fill(0.0),
        }
    }
    n
}

/// points per channel in mp_scopes
pub const SCOPE_POINTS: usize = 40;

#[no_mangle]
pub unsafe extern "C" fn mp_set_muted(p: *const MpPlayer, ch: u32, muted: i32) {
    if let Some(mut s) = state(p) {
        s.p.set_muted(ch as usize, muted != 0);
    }
}

#[no_mangle]
pub unsafe extern "C" fn mp_is_muted(p: *const MpPlayer, ch: u32) -> i32 {
    state(p)
        .map(|s| s.p.is_muted(ch as usize) as i32)
        .unwrap_or(0)
}

#[no_mangle]
pub unsafe extern "C" fn mp_num_channels(p: *const MpPlayer) -> u32 {
    state(p).map(|s| s.p.num_channels() as u32).unwrap_or(0)
}

// ---- export (the song as a sound file) ----

/// A song rendered once from the beginning for writing to a file (no audio output): the song
/// to its end (measured first, with the loop off), then `fade` more frames of it fading out.
/// A song that loops back to an earlier position fades out into its second time round; a
/// song that just stops fades out what is left of its last notes.
pub struct MpExport {
    p: Box<dyn Player>,
    /// frames before the end of the song
    song: u64,
    fade: u64,
    done: u64,
}

/// Starts exporting a song at `rate` Hz: `fade_seconds` of fade-out after its end; a song
/// longer than `max_seconds` is cut there (and faded). NULL on failure (mp_last_error).
/// Measuring the song renders it once, so this takes a moment (a fraction of real time).
#[no_mangle]
pub unsafe extern "C" fn mp_export_begin(
    data: *const u8,
    len: usize,
    rate: u32,
    stereo_separation: u32,
    fade_seconds: f32,
    max_seconds: f32,
) -> *mut MpExport {
    if data.is_null() || len == 0 {
        set_error("no data");
        return std::ptr::null_mut();
    }
    let bytes = std::slice::from_raw_parts(data, len);
    let rate = if rate == 0 { 48000 } else { rate };
    let sep = stereo_separation.min(100) as u8;
    let load = || player::load_any(bytes, rate, sep);
    let (mut a, b) = match (load(), load()) {
        (Ok(a), Ok(b)) => (a, b),
        (Err(e), _) | (_, Err(e)) => {
            set_error(&e);
            return std::ptr::null_mut();
        }
    };
    let max = (max_seconds.max(1.0) * rate as f32) as u64;
    a.play_from(0);
    a.set_stop_at_end(true);
    let mut buf = vec![0f32; 1024 * 2];
    let mut song = 0u64;
    while song < max {
        a.render_f32(&mut buf);
        song += 1024;
        if a.ended() {
            break;
        }
    }
    let mut b = b;
    b.play_from(0);
    Box::into_raw(Box::new(MpExport {
        p: b,
        song: song.min(max),
        fade: (fade_seconds.max(0.0) * rate as f32) as u64,
        done: 0,
    }))
}

/// The frames the export writes in all (song + fade-out).
#[no_mangle]
pub unsafe extern "C" fn mp_export_frames(e: *const MpExport) -> u64 {
    if e.is_null() {
        0
    } else {
        (*e).song + (*e).fade
    }
}

/// The next up to `frames` frames of interleaved stereo float (-1..1) into `out`; returns the
/// frames written (0 at the end).
#[no_mangle]
pub unsafe extern "C" fn mp_export_next(e: *mut MpExport, out: *mut f32, frames: u32) -> u32 {
    if e.is_null() || out.is_null() {
        return 0;
    }
    let e = &mut *e;
    let left = (e.song + e.fade).saturating_sub(e.done);
    let n = (frames as u64).min(left) as usize;
    if n == 0 {
        return 0;
    }
    let out = std::slice::from_raw_parts_mut(out, n * 2);
    e.p.render_f32(out);
    for (i, f) in out.chunks_exact_mut(2).enumerate() {
        let pos = e.done + i as u64;
        let g = if pos < e.song {
            1.0
        } else {
            1.0 - (pos - e.song) as f32 / e.fade.max(1) as f32
        };
        f[0] = (f[0] * g).clamp(-1.0, 1.0);
        f[1] = (f[1] * g).clamp(-1.0, 1.0);
    }
    e.done += n as u64;
    n as u32
}

#[no_mangle]
pub unsafe extern "C" fn mp_export_free(e: *mut MpExport) {
    if !e.is_null() {
        drop(Box::from_raw(e));
    }
}

pub mod kinds;
#[cfg(test)]
mod tests;
