//! The player's C API (modplay-core) exported from a plain WebAssembly module (no
//! wasm-bindgen): the visualizer prototype calls these from JavaScript, with memory from
//! v_alloc. Strings are NUL-terminated (free them with v_string_free).
use modplay_core::*;
use std::os::raw::c_char;

#[no_mangle]
pub extern "C" fn v_alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// # Safety
/// `p` from v_alloc(n).
#[no_mangle]
pub unsafe extern "C" fn v_dealloc(p: *mut u8, n: usize) {
    drop(Vec::from_raw_parts(p, 0, n.max(1)));
}
/// # Safety
/// See mp_load.
#[no_mangle]
pub unsafe extern "C" fn v_load(data: *const u8, len: usize, rate: u32, sep: u32) -> *mut MpPlayer {
    mp_load(data, len, rate, sep)
}
/// # Safety
/// See mp_free.
#[no_mangle]
pub unsafe extern "C" fn v_free(p: *mut MpPlayer) {
    mp_free(p)
}
/// # Safety
/// See mp_render.
#[no_mangle]
pub unsafe extern "C" fn v_render(p: *const MpPlayer, out: *mut f32, frames: u32) -> u32 {
    mp_render(p, out, frames)
}
/// # Safety
/// See mp_set_loop.
#[no_mangle]
pub unsafe extern "C" fn v_set_loop(p: *const MpPlayer, on: i32) {
    mp_set_loop(p, on)
}
/// # Safety
/// See mp_info_json.
#[no_mangle]
pub unsafe extern "C" fn v_info_json(p: *const MpPlayer) -> *mut c_char {
    mp_info_json(p)
}
/// # Safety
/// See mp_status_json.
#[no_mangle]
pub unsafe extern "C" fn v_status_json(p: *const MpPlayer) -> *mut c_char {
    mp_status_json(p)
}
/// # Safety
/// See mp_rows_json.
#[no_mangle]
pub unsafe extern "C" fn v_rows_json(p: *const MpPlayer, pattern: i32, first: i32, count: i32) -> *mut c_char {
    mp_rows_json(p, pattern, first, count, 0)
}
/// # Safety
/// See mp_vu.
#[no_mangle]
pub unsafe extern "C" fn v_vu(p: *const MpPlayer, out: *mut f32, n: u32) -> u32 {
    mp_vu(p, out, n)
}
/// # Safety
/// See mp_scopes.
#[no_mangle]
pub unsafe extern "C" fn v_scopes(p: *const MpPlayer, chans: *const u32, n: u32, out: *mut f32) -> u32 {
    mp_scopes(p, chans, n, out)
}
/// # Safety
/// See mp_string_free.
#[no_mangle]
pub unsafe extern "C" fn v_string_free(s: *mut c_char) {
    mp_string_free(s)
}
#[no_mangle]
pub extern "C" fn v_last_error() -> *const c_char {
    mp_last_error()
}
