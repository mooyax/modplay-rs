//! Test data shared by the integration tests.
//!
//! testdata/loop-end.{mod,xm,it} are the small generated modules that app/core's tests use
//! (from featheraudio tests/data/make-modules.py): a few seconds long, then they jump back to
//! a row already played. The longer songs come from app/songs (Public Domain, see
//! app/songs/CREDITS.md).

#![allow(dead_code)]

pub const LOOP_MOD: &[u8] = include_bytes!("../testdata/loop-end.mod");
pub const LOOP_XM: &[u8] = include_bytes!("../testdata/loop-end.xm");
pub const LOOP_IT: &[u8] = include_bytes!("../testdata/loop-end.it");
pub const SONG_MOD: &[u8] = include_bytes!("../../app/songs/drozerix_-_silicon_dancer.mod");
pub const SONG_XM: &[u8] = include_bytes!("../../app/songs/drozerix_-_war_path.xm");
pub const SONG_IT: &[u8] = include_bytes!("../../app/songs/82730-sunshine.it");
pub const SONG_S3M: &[u8] = include_bytes!("../../app/songs/kj_jose_-_a_new_frontend.s3m");

/// The three short modules, with the format name the player reports
pub const LOOP_ENDS: [(&str, &[u8], &str); 3] =
    [("loop-end.mod", LOOP_MOD, "MOD"), ("loop-end.xm", LOOP_XM, "XM (Rust engine)"), ("loop-end.it", LOOP_IT, "IT (Rust engine)")];

/// Every format, as a real song
pub const SONGS: [(&str, &[u8], &str); 4] = [
    ("silicon_dancer.mod", SONG_MOD, "MOD"),
    ("war_path.xm", SONG_XM, "XM (Rust engine)"),
    ("sunshine.it", SONG_IT, "IT (Rust engine)"),
    ("a_new_frontend.s3m", SONG_S3M, "S3M (Rust engine)"),
];

/// Largest absolute sample
pub fn peak_i16(buf: &[i16]) -> i32 {
    buf.iter().map(|&x| (x as i32).abs()).max().unwrap_or(0)
}

/// Largest absolute sample; fails on NaN or infinity
pub fn peak_f32(buf: &[f32]) -> f32 {
    assert!(buf.iter().all(|x| x.is_finite()), "NaN or infinity in the output");
    buf.iter().fold(0.0, |m, x| m.max(x.abs()))
}
