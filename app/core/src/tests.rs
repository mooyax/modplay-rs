use super::*;
use std::ffi::CStr;

const RATE: u32 = 48000;

fn load(data: &[u8]) -> *mut MpPlayer {
    let p = unsafe { mp_load(data.as_ptr(), data.len(), RATE, 20) };
    assert!(!p.is_null(), "load failed: {:?}", unsafe {
        CStr::from_ptr(mp_last_error())
    });
    p
}

fn take(s: *mut c_char) -> String {
    assert!(!s.is_null());
    let r = unsafe { CStr::from_ptr(s) }.to_str().unwrap().to_string();
    unsafe { mp_string_free(s) };
    r
}

/// renders until the song ends (loop off); returns the seconds before the end
fn play_to_end(p: *mut MpPlayer, max_seconds: f32) -> f32 {
    let mut buf = vec![0f32; 512 * 2];
    let mut frames = 0u64;
    let mut peak = 0f32;
    while (frames as f32) < max_seconds * RATE as f32 {
        let n = unsafe { mp_render(p, buf.as_mut_ptr(), 512) };
        peak = buf.iter().fold(peak, |m, x| m.max(x.abs()));
        assert!(buf.iter().all(|x| x.abs() <= 1.0));
        frames += n as u64;
        if n < 512 {
            break;
        }
    }
    assert!(peak > 0.01, "silent");
    frames as f32 / RATE as f32
}

#[test]
fn all_formats_load_play_and_end() {
    for (name, data, fmt) in [
        (
            "mod",
            &include_bytes!("../testdata/loop-end.mod")[..],
            "MOD",
        ),
        ("xm", &include_bytes!("../testdata/loop-end.xm")[..], "XM"),
        ("it", &include_bytes!("../testdata/loop-end.it")[..], "IT"),
    ] {
        let p = load(data);
        let info = take(unsafe { mp_info_json(p) });
        assert!(
            info.contains(&format!("\"format\":\"{fmt}")),
            "{name}: {info}"
        );
        assert!(info.contains("\"orders\":["), "{name}: {info}");
        assert!(info.contains("\"usedChannels\":[0"), "{name}: {info}");
        unsafe { mp_set_loop(p, 0) };
        assert_eq!(unsafe { mp_ended(p) }, 0);
        let secs = play_to_end(p, 120.0);
        assert!(secs > 0.5 && secs < 119.0, "{name}: ended after {secs} s");
        assert_eq!(unsafe { mp_ended(p) }, 1, "{name}");
        let st = take(unsafe { mp_status_json(p) });
        assert!(st.contains("\"ended\":true"), "{name}: {st}");
        // playing again from the start: the same length
        unsafe { mp_play_from(p, 0) };
        assert_eq!(unsafe { mp_ended(p) }, 0, "{name}");
        let again = play_to_end(p, 120.0);
        assert!((again - secs).abs() < 0.05, "{name}: {secs} then {again}");
        unsafe { mp_free(p) };
    }
}

#[test]
fn looping_by_default() {
    let p = load(include_bytes!("../testdata/loop-end.xm"));
    let mut buf = vec![0f32; 4800 * 2];
    // longer than the song: still going
    for _ in 0..400 {
        assert_eq!(unsafe { mp_render(p, buf.as_mut_ptr(), 4800) }, 4800);
    }
    assert_eq!(unsafe { mp_ended(p) }, 0);
    unsafe { mp_free(p) };
}

#[test]
fn rows_vu_and_mutes() {
    let p = load(include_bytes!("../testdata/loop-end.mod"));
    let nch = unsafe { mp_num_channels(p) };
    assert_eq!(nch, 4);
    let rows = take(unsafe { mp_rows_json(p, 0, 0, 4, 0) });
    assert!(rows.starts_with("[[\"") && rows.ends_with("\"]]"), "{rows}");
    assert_eq!(rows.matches('[').count(), 5, "{rows}"); // outer + 4 rows
                                                        // past the end of the pattern: nothing
    assert_eq!(take(unsafe { mp_rows_json(p, 0, 64, 4, 0) }), "[]");
    let mut buf = vec![0f32; 2400 * 2];
    unsafe { mp_render(p, buf.as_mut_ptr(), 2400) };
    let mut vu = [0f32; 8];
    assert_eq!(unsafe { mp_vu(p, vu.as_mut_ptr(), 8) }, 4);
    assert!(vu.iter().take(4).any(|&v| v > 0.0), "{vu:?}");
    unsafe { mp_set_muted(p, 0, 1) };
    assert_eq!(unsafe { mp_is_muted(p, 0) }, 1);
    unsafe { mp_free(p) };
}

#[test]
fn bad_data() {
    let junk = [1u8; 100];
    let p = unsafe { mp_load(junk.as_ptr(), junk.len(), RATE, 20) };
    assert!(p.is_null());
    let e = unsafe { CStr::from_ptr(mp_last_error()) }.to_str().unwrap();
    assert!(!e.is_empty());
    // NULL players are ignored
    let mut buf = [1f32; 4];
    assert_eq!(
        unsafe { mp_render(std::ptr::null(), buf.as_mut_ptr(), 2) },
        0
    );
    assert_eq!(buf, [0.0; 4]);
    assert!(unsafe { mp_info_json(std::ptr::null()) }.is_null());
}

#[test]
fn json_escapes() {
    assert_eq!(js("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"");
    assert_eq!(
        cell_text(&[b'C', b'-', b'3', b' ', DOT, DOT, 0, b'F']),
        "C-3 .. F"
    );
}

#[test]
fn the_position_moves_with_loop_off() {
    // (the MOD engine's end detection once froze the position and the meters)
    for d in [
        &include_bytes!("../testdata/loop-end.mod")[..],
        &include_bytes!("../testdata/loop-end.xm")[..],
        &include_bytes!("../testdata/loop-end.it")[..],
    ] {
        let p = load(d);
        unsafe { mp_set_loop(p, 0) };
        let mut buf = vec![0f32; 24000 * 2];
        unsafe { mp_render(p, buf.as_mut_ptr(), 24000) };
        let st = take(unsafe { mp_status_json(p) });
        assert!(!st.contains("\"row\":0,"), "{st}");
        let mut vu = [0f32; 8];
        let n = unsafe { mp_vu(p, vu.as_mut_ptr(), 8) } as usize;
        assert!(vu[..n].iter().any(|&v| v > 0.0), "{vu:?}");
        unsafe { mp_free(p) };
    }
}

#[test]
fn scopes() {
    for d in [
        &include_bytes!("../testdata/loop-end.mod")[..],
        &include_bytes!("../testdata/loop-end.xm")[..],
        &include_bytes!("../testdata/loop-end.it")[..],
    ] {
        let p = load(d);
        let mut buf = vec![0f32; 4800 * 2];
        unsafe { mp_render(p, buf.as_mut_ptr(), 4800) };
        let chans = [0u32, 1, 2, 3];
        let mut out = vec![9f32; 4 * SCOPE_POINTS];
        assert_eq!(
            unsafe { mp_scopes(p, chans.as_ptr(), 4, out.as_mut_ptr()) },
            4
        );
        assert!(out.iter().all(|x| x.abs() <= 1.0), "{out:?}");
        assert!(out.iter().any(|x| x.abs() > 0.01), "flat: {out:?}");
        unsafe { mp_free(p) };
    }
}

#[test]
fn export_renders_the_song_then_fades_out() {
    for data in [
        &include_bytes!("../testdata/loop-end.mod")[..],
        &include_bytes!("../testdata/loop-end.xm")[..],
        &include_bytes!("../testdata/loop-end.it")[..],
    ] {
        // the song's length, as the player sees it
        let p = load(data);
        unsafe { mp_set_loop(p, 0) };
        let secs = play_to_end(p, 600.0);
        unsafe { mp_free(p) };

        let e = unsafe { mp_export_begin(data.as_ptr(), data.len(), RATE, 20, 2.0, 600.0) };
        assert!(!e.is_null());
        let total = unsafe { mp_export_frames(e) };
        let song = total - 2 * RATE as u64;
        assert!(
            (song as f32 / RATE as f32 - secs).abs() < 0.1,
            "song {} s, played {} s",
            song as f32 / RATE as f32,
            secs
        );
        let mut buf = vec![0f32; 4096 * 2];
        let (mut got, mut peak, mut tail_peak) = (0u64, 0f32, 0f32);
        loop {
            let n = unsafe { mp_export_next(e, buf.as_mut_ptr(), 4096) } as u64;
            if n == 0 {
                break;
            }
            for (i, f) in buf[..n as usize * 2].chunks_exact(2).enumerate() {
                let a = f[0].abs().max(f[1].abs());
                assert!(a <= 1.0);
                peak = peak.max(a);
                if got + i as u64 >= total - RATE as u64 / 10 {
                    tail_peak = tail_peak.max(a);
                }
            }
            got += n;
        }
        unsafe { mp_export_free(e) };
        assert_eq!(got, total);
        assert!(peak > 0.01, "silent");
        assert!(
            tail_peak <= peak * 0.06,
            "no fade: tail {tail_peak} peak {peak}"
        );
    }

    // a song cut at max_seconds
    let data = &include_bytes!("../testdata/loop-end.mod")[..];
    let e = unsafe { mp_export_begin(data.as_ptr(), data.len(), RATE, 20, 1.0, 1.0) };
    assert!(unsafe { mp_export_frames(e) } <= 2 * RATE as u64 + 1024);
    unsafe { mp_export_free(e) };
}
