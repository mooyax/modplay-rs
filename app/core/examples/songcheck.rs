//! Plays songs through the C API to their end (loop off) and prints what the app will show:
//!   cargo run --release --example songcheck -- app/songs/*.mod ...
use modplay_core::*;
use std::ffi::CStr;

fn main() {
    for path in std::env::args().skip(1) {
        let data = std::fs::read(&path).unwrap();
        let p = unsafe { mp_load(data.as_ptr(), data.len(), 48000, 20) };
        if p.is_null() {
            println!("{path}: LOAD FAILED {:?}", unsafe {
                CStr::from_ptr(mp_last_error())
            });
            continue;
        }
        let info = unsafe { CStr::from_ptr(mp_info_json(p)) }
            .to_string_lossy()
            .into_owned();
        let short: String = info
            .split(",\"samples\"")
            .next()
            .unwrap_or("")
            .chars()
            .take(160)
            .collect();
        let used = info
            .split("\"usedChannels\":[")
            .nth(1)
            .and_then(|s| s.split(']').next())
            .unwrap_or("")
            .split(',')
            .filter(|s| !s.is_empty())
            .count();
        unsafe { mp_set_loop(p, 0) };
        let mut buf = vec![0f32; 1024 * 2];
        let (mut frames, mut peak, mut clip, mut sum) = (0u64, 0f32, 0u64, 0f64);
        let t = std::time::Instant::now();
        loop {
            let n = unsafe { mp_render(p, buf.as_mut_ptr(), 1024) };
            for x in &buf[..n as usize * 2] {
                peak = peak.max(x.abs());
                if x.abs() >= 0.999 {
                    clip += 1;
                }
                sum += (*x as f64) * (*x as f64);
            }
            frames += n as u64;
            if n < 1024 || frames > 48000 * 900 {
                break;
            }
        }
        let secs = frames as f64 / 48000.0;
        let rms = (sum / (frames.max(1) * 2) as f64).sqrt();
        println!("{path}\n  {short}...\n  used {used} ch, {}:{:02} long, peak {peak:.2}, rms {rms:.3}, clipped samples {clip}, render {:.0}x realtime",
            (secs as u64) / 60, (secs as u64) % 60, secs / t.elapsed().as_secs_f64());
        unsafe { mp_free(p) };
    }
}
