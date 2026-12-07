// When does the first sound come, right after mp_load? (and status at that time)
use modplay_core::*;
use std::ffi::CStr;
fn main() {
    for path in std::env::args().skip(1) {
        let data = std::fs::read(&path).unwrap();
        let p = unsafe { mp_load(data.as_ptr(), data.len(), 48000, 20) };
        let st0 = unsafe { CStr::from_ptr(mp_status_json(p)) }
            .to_string_lossy()
            .into_owned();
        let mut buf = vec![0f32; 256 * 2];
        let mut first = None;
        for blk in 0..400 {
            unsafe { mp_render(p, buf.as_mut_ptr(), 256) };
            if let Some(i) = buf.iter().position(|x| x.abs() > 0.001) {
                first = Some(blk * 256 + i / 2);
                break;
            }
        }
        println!(
            "{path}: first sound at {:?} ms; status at load {st0}",
            first.map(|f| f as f32 / 48.0)
        );
    }
}
