use modplay_core::*;
use std::ffi::CStr;
fn main() {
    let path = std::env::args().nth(1).unwrap();
    let data = std::fs::read(&path).unwrap();
    let p = unsafe { mp_load(data.as_ptr(), data.len(), 48000, 20) };
    unsafe { mp_set_loop(p, 0) };
    let mut buf = vec![0f32; 512 * 2];
    for i in 0..12 {
        for _ in 0..47 {
            unsafe { mp_render(p, buf.as_mut_ptr(), 512) };
        }
        let st = unsafe { CStr::from_ptr(mp_status_json(p)) }
            .to_string_lossy()
            .into_owned();
        let rows = unsafe { CStr::from_ptr(mp_rows_json(p, 0, 0, 2, 0)) }
            .to_string_lossy()
            .into_owned();
        let mut vu = [0f32; 8];
        let n = unsafe { mp_vu(p, vu.as_mut_ptr(), 8) };
        println!(
            "{i}: {st} vu {:?}{}",
            &vu[..n as usize],
            if i == 0 {
                format!(" rows {rows}")
            } else {
                String::new()
            }
        );
    }
}
