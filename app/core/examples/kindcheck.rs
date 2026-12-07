//! Prints how each instrument is used and what kind it is guessed to be:
//!   cargo run --release --example kindcheck -- app/songs/*
use modplay::player;
use modplay_core::kinds;

fn main() {
    for path in std::env::args().skip(1) {
        let data = std::fs::read(&path).unwrap();
        let pl = match player::load_any(&data, 48000, 20) {
            Ok(p) => p,
            Err(e) => {
                println!("{path}: {e}");
                continue;
            }
        };
        println!("\n{path} ({}, {} ch)", pl.format_name(), pl.num_channels());
        let t = std::time::Instant::now();
        let g = kinds::classify(pl.as_ref());
        println!("  classify {:.1} ms", t.elapsed().as_secs_f64() * 1000.0);
        let u = kinds::usage(pl.as_ref());
        for (i, x) in u.iter().enumerate().skip(1) {
            if x.notes == 0 {
                continue;
            }
            let name = pl.sample_info(i as i32 - 1).name;
            let distinct = x.pitches.iter().filter(|&&c| c > 0).count();
            println!(
                "{i:3} {:<24} n{:5} pit{:3} {:3}-{:3} mean{:5.1} top{:4.2} beat{:4.2} chord{:4.2} hold{:5.1} ch{:2} loop{:5}",
                name.chars().filter(|c| !c.is_control()).take(24).collect::<String>(),
                x.notes, distinct, x.min, x.max, x.mean, x.top_share, x.on_beat, x.chord, x.hold, x.channels,
                match x.looped { Some(true) => "yes", Some(false) => "no", None => "?" }
            );
            let by_use = kinds::kind_from_usage(x).0.name();
            println!(
                "      => {:<5} {:.2} {}  (usage alone: {by_use})",
                g[i].kind.name(),
                g[i].confidence,
                if g[i].by_name { "name" } else { "" }
            );
            if let Some(s) = x.sound {
                println!(
                    "      periodic {:4.2}  sounds {:>6}  len {:>6}  decay {:4.2}",
                    s.periodic,
                    s.pitch.map(|p| format!("{p:.1}")).unwrap_or("-".into()),
                    s.seconds
                        .map(|t| format!("{t:.2}s"))
                        .unwrap_or("loop".into()),
                    s.decay
                );
            }
        }
    }
}
