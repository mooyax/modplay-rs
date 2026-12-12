//! Tests of the `Player` layer (src/player.rs) for every format: loading, playing to the end,
//! looping, stopping, muting, the pattern view and the analysis data the GUI and the app use.

mod common;

use common::*;
use modplay::player::{is_it, load_any, own_engine, CellView, Player, VuState};

const RATE: u32 = 48000;
/// What is left right after a stop or a mute: the ProTracker engine's Amiga filters let the
/// last level fade out over a few ms (a few LSB), the other engines go straight to 0.
const QUIET: i32 = 16;
/// 0.1 s of interleaved stereo
const BLOCK: usize = RATE as usize / 10 * 2;

fn load(data: &[u8]) -> Box<dyn Player> {
    load_any(data, RATE, 20).unwrap_or_else(|e| panic!("load failed: {e}"))
}

fn playing(data: &[u8]) -> Box<dyn Player> {
    let mut p = load(data);
    p.play_from(0);
    p
}

/// Renders `blocks` blocks of 0.1 s and returns the loudest sample seen
fn play(p: &mut dyn Player, blocks: usize) -> i32 {
    let mut buf = vec![0i16; BLOCK];
    let mut loudest = 0;
    for _ in 0..blocks {
        p.render(&mut buf);
        loudest = loudest.max(peak_i16(&buf));
    }
    loudest
}

#[test]
fn format_detection() {
    assert!(is_it(LOOP_IT));
    assert!(is_it(SONG_IT));
    for d in [LOOP_MOD, LOOP_XM, SONG_S3M, &b"IMP"[..], &[][..]] {
        assert!(!is_it(d));
    }
    for d in [LOOP_XM, LOOP_IT, SONG_XM, SONG_IT, SONG_S3M] {
        assert!(own_engine(d));
    }
    for d in [LOOP_MOD, SONG_MOD, &[0u8; 1084][..], &[][..]] {
        assert!(!own_engine(d));
    }
}

#[test]
fn every_format_loads_with_its_engine() {
    for (name, data, format) in SONGS.iter().chain(LOOP_ENDS.iter()) {
        let p = load(data);
        assert_eq!(p.format_name(), *format, "{name}");
        assert_eq!(p.is_protracker(), *format == "MOD", "{name}");
        assert_eq!(p.has_volume_column(), *format != "MOD", "{name}");
        assert_eq!(p.file_size(), data.len(), "{name}");
        assert!(p.num_channels() >= 2, "{name}: {} channels", p.num_channels());
        assert!(p.num_orders() >= 1, "{name}");
        assert!(p.num_samples() >= 1, "{name}");
        assert!(!p.title().is_empty(), "{name}: no title");
        // loaded, but not playing until play_from
        assert!(!p.status().playing, "{name}");
    }

    let p = load(LOOP_MOD);
    assert_eq!((p.title().as_str(), p.num_channels(), p.num_orders(), p.num_samples()), ("loop end", 4, 2, 31));
    assert_eq!(p.timing_text(), "CIA");
    let p = load(SONG_S3M);
    assert_eq!((p.title().as_str(), p.num_channels(), p.num_orders(), p.timing_text().as_str()), ("A New Frontend", 8, 13, "S3M"));
    assert_eq!(load(LOOP_XM).timing_text(), "XM LIN");
    assert_eq!(load(LOOP_IT).timing_text(), "IT");
}

#[test]
fn nothing_plays_before_play_from() {
    for (name, data, _) in LOOP_ENDS {
        let mut p = load(data);
        assert_eq!(play(p.as_mut(), 5), 0, "{name}");
    }
}

#[test]
fn songs_play_with_sound() {
    for (name, data, _) in SONGS {
        let mut p = playing(data);
        let mut buf = vec![0f32; BLOCK];
        let mut loudest = 0f32;
        for _ in 0..30 {
            p.render_f32(&mut buf);
            loudest = loudest.max(peak_f32(&buf));
        }
        assert!(loudest > 0.05 && loudest <= 1.0, "{name}: peak {loudest}");
        let st = p.status();
        assert!(st.playing, "{name}");
        assert!((st.seconds - 3.0).abs() < 0.2, "{name}: {} s after 3 s of audio", st.seconds);
        assert!(st.bpm > 0 && st.speed > 0, "{name}: bpm {} speed {}", st.bpm, st.speed);
    }
}

#[test]
fn stop_at_end_ends_the_song() {
    for (name, data, _) in LOOP_ENDS {
        let mut p = playing(data);
        p.set_stop_at_end(true);
        let mut blocks = 0;
        let mut loudest = 0;
        while !p.ended() {
            loudest = loudest.max(play(p.as_mut(), 1));
            blocks += 1;
            assert!(blocks < 300, "{name}: not ended after 30 s");
        }
        let secs = blocks as f64 / 10.0;
        assert!(secs > 1.0, "{name}: ended after {secs} s");
        assert!(loudest > 1000, "{name}: peak {loudest}");
    }
}

#[test]
fn songs_loop_by_default() {
    for (name, data, _) in LOOP_ENDS {
        let mut p = playing(data);
        // the songs are about 5 s long: play three times as long
        play(p.as_mut(), 150);
        assert!(!p.ended(), "{name}");
        assert!(p.status().playing, "{name}");
        assert!(play(p.as_mut(), 10) > 1000, "{name}: silent after looping");
    }
}

#[test]
fn stop_silences() {
    for (name, data, _) in SONGS.iter().chain(LOOP_ENDS.iter()) {
        let mut p = playing(data);
        play(p.as_mut(), 10);
        p.stop();
        assert!(!p.status().playing, "{name}");
        play(p.as_mut(), 1); // the filters' tail
        let rest = play(p.as_mut(), 3);
        assert!(rest <= QUIET, "{name}: sound after stop ({rest})");
    }
}

#[test]
fn play_from_moves_the_position() {
    for (name, data, _) in SONGS {
        let mut p = playing(data);
        p.play_from(2);
        assert_eq!(p.status().order, 2, "{name}");
        play(p.as_mut(), 1);
        assert!(p.status().order >= 2, "{name}");
        // out of range clamps instead of failing
        p.play_from(-5);
        assert_eq!(p.status().order, 0, "{name}");
    }
}

#[test]
fn muting_every_channel_silences() {
    for (name, data, _) in SONGS {
        let mut p = playing(data);
        play(p.as_mut(), 5);
        for ch in 0..p.num_channels() {
            p.set_muted(ch, true);
            assert!(p.is_muted(ch), "{name}: {ch}");
        }
        // channels past the end are ignored
        p.set_muted(200, true);
        assert!(!p.is_muted(200), "{name}");
        play(p.as_mut(), 1); // the volume ramps and the filters' tail
        let rest = play(p.as_mut(), 10);
        assert!(rest <= QUIET, "{name}: sound with every channel muted ({rest})");

        for ch in 0..p.num_channels() {
            p.set_muted(ch, false);
        }
        assert!(play(p.as_mut(), 30) > 0, "{name}: silent after unmuting");
    }
}

#[test]
fn render_and_render_f32_agree() {
    for (name, data, _) in SONGS {
        let mut a = playing(data);
        let mut b = playing(data);
        let mut i = vec![0i16; BLOCK];
        let mut f = vec![0f32; BLOCK];
        for _ in 0..10 {
            a.render(&mut i);
            b.render_f32(&mut f);
            for (k, (&x, &y)) in i.iter().zip(&f).enumerate() {
                assert!((x as f32 - y * 32768.0).abs() <= 2.0, "{name}: sample {k}: {x} vs {y}");
            }
        }
    }
}

#[test]
fn the_same_song_renders_the_same() {
    for (name, data, _) in SONGS {
        let mut a = playing(data);
        let mut b = playing(data);
        let (mut x, mut y) = (vec![0i16; BLOCK], vec![0i16; BLOCK]);
        for _ in 0..10 {
            a.render(&mut x);
            b.render(&mut y);
            assert_eq!(x, y, "{name}");
        }
    }
}

#[test]
fn pattern_cells() {
    let text = |p: &dyn Player, pat, row, ch, view| String::from_utf8_lossy(&p.cell(pat, row, ch, view)).into_owned();

    let p = load(LOOP_MOD);
    assert_eq!(p.order_pattern(0), Some(0));
    assert_eq!(p.num_rows(0), 64);
    assert_eq!(text(p.as_ref(), 0, 0, 0, CellView::Effect), "C-201000");
    assert_eq!(text(p.as_ref(), 0, 1, 0, CellView::Effect), "---00000");

    let p = load(LOOP_XM);
    assert_eq!(p.num_rows(0), 16);
    assert_eq!(text(p.as_ref(), 0, 0, 0, CellView::Effect), "C-401\u{2}\u{2}\u{2}");
    let p = load(LOOP_IT);
    assert_eq!(p.num_rows(0), 16);
    assert_eq!(text(p.as_ref(), 0, 0, 0, CellView::Effect), "C-501\u{2}\u{2}\u{2}");

    let p = load(SONG_S3M);
    assert_eq!(text(p.as_ref(), 0, 0, 0, CellView::Effect), "D#401A05");

    // outside the song: blank cells and no pattern, never a panic
    for (name, data, _) in SONGS.iter().chain(LOOP_ENDS.iter()) {
        let p = load(data);
        let n = p.num_orders();
        assert_eq!(p.order_pattern(-1), None, "{name}");
        assert_eq!(p.order_pattern(n + 300), None, "{name}");
        let pat = p.order_pattern(0).unwrap();
        for (row, ch) in [(-1, 0), (10_000, 0), (0, p.num_channels()), (0, 999)] {
            assert_eq!(p.cell(pat, row, ch, CellView::Effect), [b' '; 8], "{name}: row {row} ch {ch}");
        }
        for view in [CellView::Effect, CellView::Volume] {
            let _ = p.cell(-1, 0, 0, view);
            let _ = p.cell(9999, 0, 0, view);
        }
    }
}

#[test]
fn scopes_vu_and_waves_while_playing() {
    for (name, data, _) in SONGS {
        let mut p = playing(data);
        play(p.as_mut(), 10);
        let n = p.num_channels();
        let scopes: Vec<_> = (0..n).filter_map(|ch| p.scope(ch)).collect();
        assert!(scopes.iter().any(|s| s.volume > 0 && s.samples.iter().any(|&x| x != 0)), "{name}: every scope flat");

        let moving = (0..n).any(|ch| match p.vu(ch) {
            VuState::Level(l) => l > 0,
            VuState::Trigger(count, height) => count > 0 && height > 0,
        });
        assert!(moving, "{name}: no VU movement");

        let waves = (0..p.num_samples()).filter_map(|i| p.wave(i, 60)).filter(|w| !w.data.is_empty()).count();
        assert!(waves > 0, "{name}: no sample waveforms");
        assert!(p.wave(-1, 60).is_none(), "{name}");
    }
}

#[test]
fn sample_info_covers_every_sample() {
    for (name, data, _) in SONGS {
        let p = load(data);
        let named = (0..p.num_samples()).filter(|&i| !p.sample_info(i).name.trim().is_empty()).count();
        assert!(named > 0, "{name}: no sample names");
        // out of range indexes do not panic
        let _ = p.sample_info(-1);
        let _ = p.sample_info(10_000);
    }
}

#[test]
fn bad_data_is_an_error() {
    for d in [&[][..], &[0u8; 4096][..], &b"IMPM"[..], &b"Extended Module: "[..]] {
        let Err(e) = load_any(d, RATE, 20) else { panic!("{d:?} loaded") };
        // the Rust engines play IT, XM and S3M: the error must not say those are unsupported
        assert!(!e.contains("not supported"), "{d:?}: {e}");
    }
}

#[test]
fn cut_files_do_not_panic() {
    // whatever is left of a cut file either loads and plays or is an error
    for (name, data, _) in SONGS.iter().chain(LOOP_ENDS.iter()) {
        for keep in [16, 64, 200, 600, data.len() / 3, data.len() / 2, data.len() - 1] {
            if let Ok(mut p) = load_any(&data[..keep.min(data.len())], RATE, 20) {
                p.play_from(0);
                let mut buf = vec![0f32; BLOCK];
                for _ in 0..5 {
                    p.render_f32(&mut buf);
                    peak_f32(&buf);
                }
                let _ = (name, p.status());
            }
        }
    }
}

#[test]
fn out_of_range_channels_do_not_panic() {
    // the GUI and the app may ask about more channels than a song has (a 6-channel XM shown
    // with 16 scopes, a channel count kept from the previous song): those are silent
    for (name, data, _) in SONGS.iter().chain(LOOP_ENDS.iter()) {
        let mut p = playing(data);
        play(p.as_mut(), 5);
        let n = p.num_channels();
        for ch in [n, n + 1, 2 * n, 2 * n + 1, 64, 255, 1000, usize::MAX] {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if let Some(s) = p.scope(ch) {
                    assert_eq!(s.volume, 0, "{name}: scope({ch}) of a channel the song does not have");
                }
                match p.vu(ch) {
                    VuState::Level(l) => assert_eq!(l, 0, "{name}: vu({ch})"),
                    VuState::Trigger(..) => {}
                }
                assert!(!p.is_muted(ch), "{name}: is_muted({ch})");
                let _ = p.cell(0, 0, ch, CellView::Effect);
            }));
            assert!(r.is_ok(), "{name}: channel {ch} of {n} panicked");
            p.set_muted(ch, true);
        }
        // and it still plays
        assert!(play(p.as_mut(), 2) > 0, "{name}: silent after out of range calls");
    }
}
