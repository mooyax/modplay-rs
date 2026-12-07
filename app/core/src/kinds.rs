//! Guesses what each instrument of a song is (drums, bass, lead, pad, other) from how the
//! patterns use it, helped by its name. Works on the cells every backend shows, so the same
//! code serves MOD, S3M, XM and IT.
use modplay::player::{CellView, Player, VolumeEnvelope, Wave};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Drums,
    Bass,
    Lead,
    Pad,
    Other,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Drums => "drums",
            Kind::Bass => "bass",
            Kind::Lead => "lead",
            Kind::Pad => "pad",
            Kind::Other => "other",
        }
    }
}

/// How the patterns use one instrument (numbers as written in the patterns, 1-based).
#[derive(Clone, Default, Debug)]
pub struct Usage {
    pub notes: u32,
    /// notes per pitch (pitch 0..120, C-0 = 0, the octave digit as written)
    pub pitches: Vec<u32>,
    pub min: i32,
    pub max: i32,
    pub mean: f32,
    /// share of the notes on the instrument's most used pitch
    pub top_share: f32,
    /// share of the notes on rows 0, 4, 8 ... of the pattern
    pub on_beat: f32,
    /// share of the notes that are part of a chord: started on a row where the same
    /// instrument starts another pitch in another channel, or played as an arpeggio
    pub chord: f32,
    /// share of the notes played as an arpeggio (0xy in MOD / XM, Jxy in IT / S3M)
    pub arp: f32,
    /// mean rows from a note to the next event (note, note off, other note) in its channel
    pub hold: f32,
    pub channels: u32,
    pub looped: Option<bool>,
    /// what the sample sounds like (None if the backend cannot tell)
    pub sound: Option<Sound>,
}

/// Measured from the sample an instrument plays for its most used pitch.
#[derive(Clone, Copy, Default, Debug)]
pub struct Sound {
    /// 0..1: how strongly the waveform repeats (pitched); noise is low
    pub periodic: f32,
    /// the pitch it really sounds at, for the instrument's mean written pitch (C-0 = 0),
    /// if it is pitched
    pub pitch: Option<f32>,
    /// seconds until it ends at the most used pitch, by the sample's end or the volume
    /// envelope's (None: it lasts as long as the note)
    pub seconds: Option<f32>,
    /// loudness three quarters of the way through relative to the loudest (1 if it lasts)
    pub decay: f32,
    /// seconds the volume envelope takes to reach its loudest (0 without one)
    pub attack: f32,
}

/// Level of an envelope at `t` ticks (the last point's level after it)
fn env_at(e: &VolumeEnvelope, t: f32) -> f32 {
    let p = &e.points;
    if p.is_empty() {
        return 1.0;
    }
    for w in p.windows(2) {
        let ((t0, v0), (t1, v1)) = (w[0], w[1]);
        if t <= t1 as f32 {
            if t1 <= t0 || t <= t0 as f32 {
                return v0;
            }
            return v0 + (v1 - v0) * (t - t0 as f32) / (t1 - t0) as f32;
        }
    }
    p[p.len() - 1].1
}

/// Ticks until a non-holding envelope fades out for good (None if it never does)
fn env_end(e: &VolumeEnvelope) -> Option<f32> {
    const QUIET: f32 = 0.08;
    let p = &e.points;
    if e.holds || p.last().map_or(true, |l| l.1 > QUIET) {
        return None;
    }
    // after the last point above QUIET: where the line down from it crosses QUIET
    let k = p.iter().rposition(|x| x.1 > QUIET)?;
    let ((t0, v0), (t1, v1)) = (p[k], p[k + 1]);
    Some(t0 as f32 + (t1 - t0) as f32 * (v0 - QUIET) / (v0 - v1).max(1e-6))
}

/// The sample played from `start` for `n` frames, following its loop
fn unrolled(w: &Wave, start: usize, n: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(n);
    let mut i = start;
    while out.len() < n {
        if let Some((a, b)) = w.looped {
            if i >= b.min(w.data.len()) {
                if b.min(w.data.len()) <= a + 1 {
                    break;
                }
                i = a;
            }
        } else if i >= w.data.len() {
            break;
        }
        out.push(w.data[i]);
        i += 1;
    }
    out
}

fn rms(x: &[f32]) -> f32 {
    if x.is_empty() {
        return 0.0;
    }
    (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
}

/// Strongest repetition of `x`: (normalized autocorrelation 0..1, period in frames)
fn periodicity(x: &[f32], lag_cap: usize) -> (f32, usize) {
    let n = x.len();
    if n < 64 {
        return (0.0, 0);
    }
    let max_lag = (n / 2).min(1024).min(lag_cap);
    let half = n - max_lag;
    let e0: f32 = x[..half].iter().map(|v| v * v).sum();
    if e0 <= 1e-9 {
        return (0.0, 0);
    }
    let r = |l: usize| -> f32 {
        let mut c = 0f32;
        let mut e1 = 0f32;
        for i in 0..half {
            c += x[i] * x[i + l];
            e1 += x[i + l] * x[i + l];
        }
        if e1 <= 1e-9 {
            0.0
        } else {
            c / (e0 * e1).sqrt()
        }
    };
    // past the first dip below zero, so lag 0's own peak does not count
    let mut l = 1;
    while l < max_lag && r(l) > 0.0 {
        l += 1;
    }
    let rs: Vec<(usize, f32)> = (l..max_lag).map(|l| (l, r(l))).collect();
    let best = rs.iter().map(|x| x.1).fold(0f32, f32::max);
    // the shortest period that repeats almost as well (a period's multiples repeat too)
    let Some(mut k) = rs.iter().position(|x| x.1 >= best * 0.9 && best > 0.0) else { return (0.0, 0) };
    // up to the top of that peak
    while k + 1 < rs.len() && rs[k + 1].1 >= rs[k].1 {
        k += 1;
    }
    (best.max(0.0), rs[k].0)
}

/// `tps`: ticks per second (for envelopes)
fn sound(w: &Wave, top: i32, mean: f32, tps: f32) -> Option<Sound> {
    let len = w.data.len();
    if len < 16 {
        return None;
    }
    let rate_at = |p: f32| w.ref_rate * 2f32.powf((p - w.ref_pitch) / 12.0);
    // skip the attack a little, unless the whole sample is short
    let start = if w.looped.is_some() { (len / 16).min(1024) } else { (len / 10).min(2048) };
    let x = unrolled(w, start, 2048);
    // a long loop repeats perfectly at its own length, even noise: look at shorter lags
    let cap = match w.looped {
        Some((a, b)) if b - a >= 512 => (b - a) * 9 / 10,
        _ => usize::MAX,
    };
    let (periodic, period) = periodicity(&x, cap);
    let pitch = (period > 0).then(|| {
        let hz = rate_at(mean) / period as f32;
        12.0 * (hz / 16.351_6).log2()
    });
    // the sample alone
    let rate = rate_at(top as f32);
    let (mut seconds, mut decay) = if w.looped.is_some() {
        (None, 1.0)
    } else {
        let q = (len / 4).max(1);
        let a = rms(&w.data[..q]);
        (Some(len as f32 / rate), if a > 0.0 { rms(&w.data[len - q..]) / a } else { 0.0 })
    };
    // shaped by the volume envelope: it can cut a looped sample short (a drum) or fade in
    let mut attack = 0.0;
    if let Some(e) = &w.env {
        let peak_at = e.points.iter().fold((0u32, -1f32), |b, &(t, v)| if v > b.1 { (t, v) } else { b });
        attack = peak_at.0 as f32 / tps;
        if let Some(end) = env_end(e) {
            let t = end / tps;
            if seconds.map_or(true, |s| t < s) {
                seconds = Some(t);
            }
        }
        if let Some(t) = seconds {
            // the envelope's level three quarters of the way through, against its loudest
            let lvl = env_at(e, t * 0.75 * tps) / peak_at.1.max(1e-6);
            // the sample's own fade counts too (it is measured over its whole length)
            let own = if w.looped.is_some() { 1.0 } else { decay };
            decay = lvl.min(own);
        }
    }
    Some(Sound { periodic, pitch, seconds, decay, attack })
}

/// Pitch of a cell's note ("C-3", "C#4"), C-0 = 0
fn pitch(c: &[u8]) -> Option<i32> {
    let base = match c[0] {
        b'C' => 0,
        b'D' => 2,
        b'E' => 4,
        b'F' => 5,
        b'G' => 7,
        b'A' => 9,
        b'B' => 11,
        _ => return None,
    };
    let sharp = if c[1] == b'#' { 1 } else { 0 };
    let oct = (c[2] as char).to_digit(10)? as i32;
    Some(base + sharp + 12 * oct)
}

/// Any event that ends the channel's previous note: a note, note off / cut ("===", "^^^")
fn ends_note(c: &[u8]) -> bool {
    pitch(c).is_some() || c[0] == b'=' || c[0] == b'^'
}

/// An arpeggio in a cell's effect: "0xy" (MOD, XM) or "Jxy" (IT, S3M), xy not 00
fn arpeggio(c: &[u8], letter: u8) -> bool {
    c[5] == letter && (c[6] != b'0' || c[7] != b'0') && c[6].is_ascii_hexdigit() && c[7].is_ascii_hexdigit()
}

/// Instrument number of a cell: hex for ProTracker, else decimal up to 99 then hex
fn instrument(c: &[u8], protracker: bool) -> u32 {
    let s = &c[3..5];
    let hex = |b: u8| (b as char).to_digit(16);
    let dec = |b: u8| (b as char).to_digit(10);
    if protracker {
        match (hex(s[0]), hex(s[1])) {
            (Some(a), Some(b)) => a * 16 + b,
            _ => 0,
        }
    } else {
        match (dec(s[0]), dec(s[1])) {
            (Some(a), Some(b)) => a * 10 + b,
            _ => match (hex(s[0]), hex(s[1])) {
                (Some(a), Some(b)) => a * 16 + b,
                _ => 0,
            },
        }
    }
}

/// Usage of every instrument, index = instrument number (0 unused). Each order is walked in
/// play order, so repeated patterns count again (what the listener hears).
pub fn usage(pl: &dyn Player) -> Vec<Usage> {
    let n = pl.num_samples().max(0) as usize + 1;
    let nch = pl.num_channels();
    let pt = pl.is_protracker();
    let mut u = vec![Usage { pitches: vec![0; 121], min: i32::MAX, max: i32::MIN, ..Default::default() }; n];
    let mut sum = vec![0f64; n];
    let mut beat = vec![0u32; n];
    let mut chord = vec![0u32; n];
    let mut hold = vec![(0f64, 0u32); n];
    let mut chans = vec![vec![false; nch]; n];
    let mut cur = vec![0u32; nch];
    let arp_letter = if pt || pl.format_name().starts_with("XM") { b'0' } else { b'J' };
    let mut arp = vec![0u32; n];
    let mut both = vec![0u32; n];
    // the note sounding in each channel: (instrument, counted as an arpeggio, counted as a chord)
    let mut sounding: Vec<Option<(usize, bool, bool)>> = vec![None; nch];
    // the song's starting tempo: 125 BPM is 50 ticks per second
    let tps = pl.status().bpm.max(32) as f32 * 2.0 / 5.0;
    for o in 0..pl.num_orders() {
        let Some(pat) = pl.order_pattern(o) else { continue };
        let rows = pl.num_rows(pat);
        let cells: Vec<Vec<[u8; 8]>> = (0..rows).map(|r| (0..nch).map(|ch| pl.cell(pat, r, ch, CellView::Effect)).collect()).collect();
        for r in 0..rows as usize {
            // notes started on this row: (instrument, pitch, channel)
            let mut row_notes: Vec<(u32, i32, usize)> = Vec::new();
            for ch in 0..nch {
                let c = &cells[r][ch];
                let ins = instrument(c, pt);
                if ins > 0 {
                    cur[ch] = ins;
                }
                if c[0] == b'=' || c[0] == b'^' {
                    sounding[ch] = None;
                }
                let Some(p) = pitch(c) else {
                    // an arpeggio on a note already sounding
                    if arpeggio(c, arp_letter) {
                        if let Some((i, a @ false, in_chord)) = &mut sounding[ch] {
                            *a = true;
                            arp[*i] += 1;
                            if *in_chord {
                                both[*i] += 1;
                            }
                        }
                    }
                    continue;
                };
                let i = cur[ch] as usize;
                if i == 0 || i >= n {
                    sounding[ch] = None;
                    continue;
                }
                let on_arp = arpeggio(c, arp_letter);
                if on_arp {
                    arp[i] += 1;
                }
                sounding[ch] = Some((i, on_arp, false));
                let x = &mut u[i];
                x.notes += 1;
                x.pitches[p.clamp(0, 120) as usize] += 1;
                x.min = x.min.min(p);
                x.max = x.max.max(p);
                sum[i] += p as f64;
                if r % 4 == 0 {
                    beat[i] += 1;
                }
                chans[i][ch] = true;
                row_notes.push((i as u32, p, ch));
                // rows until the next event in this channel (to the pattern end at most)
                let next = (r + 1..rows as usize).find(|&k| ends_note(&cells[k][ch])).unwrap_or(rows as usize);
                hold[i].0 += (next - r) as f64;
                hold[i].1 += 1;
            }
            for &(i, p, ch) in &row_notes {
                if row_notes.iter().any(|&(j, q, _)| j == i && q != p) {
                    chord[i as usize] += 1;
                    if let Some(s) = &mut sounding[ch] {
                        s.2 = true;
                        // already an arpeggio: the note counts once
                        if s.1 {
                            both[i as usize] += 1;
                        }
                    }
                }
            }

        }
    }
    for i in 1..n {
        let x = &mut u[i];
        let info = pl.sample_info(i as i32 - 1);
        x.looped = info.loop_length.map(|l| l > 2).or(if info.length.is_some() { Some(false) } else { None });
        if x.notes == 0 {
            continue;
        }
        let nf = x.notes as f32;
        x.mean = (sum[i] / x.notes as f64) as f32;
        x.top_share = *x.pitches.iter().max().unwrap() as f32 / nf;
        x.on_beat = beat[i] as f32 / nf;
        x.chord = (chord[i] + arp[i] - both[i]) as f32 / nf;
        x.arp = arp[i] as f32 / nf;
        x.hold = (hold[i].0 / hold[i].1.max(1) as f64) as f32;
        x.channels = chans[i].iter().filter(|&&b| b).count() as u32;
        let top = x.pitches.iter().enumerate().max_by_key(|(_, &c)| c).map(|(p, _)| p as i32).unwrap_or(48);
        x.sound = pl.wave(i as i32 - 1, top).and_then(|w| sound(&w, top, x.mean, tps));
    }
    u
}

/// Kind suggested by an instrument's name ("Kick", "Slap bass", "Strings" ...)
pub fn kind_from_name(name: &str) -> Option<Kind> {
    let low = name.to_lowercase();
    let words: Vec<&str> = low.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let word = |list: &[&str]| words.iter().any(|w| list.contains(w));
    let part = |list: &[&str]| list.iter().any(|k| low.contains(k));
    // drums before bass: "bass drum"
    if part(&["kick", "snare", "hihat", "hi-hat", "hi hat", "cymbal", "crash", "drum", "perc", "clap", "shaker", "tambourine", "cowbell", "conga", "bongo", "timbale", "jingle", "rimshot", "bass dr"])
        || word(&["bd", "sd", "hh", "hat", "chh", "ohh", "ride", "tom", "toms", "rim", "cym", "tamb", "kik", "snr"])
    {
        return Some(Kind::Drums);
    }
    if part(&["bass"]) || word(&["bas", "sub", "808"]) {
        return Some(Kind::Bass);
    }
    if part(&["pad", "string", "choir", "ahs", "aahs", "oohs", "organ", "strng", "atmos", "ambient", "warm"]) || word(&["str", "strs", "chord", "chords"]) {
        return Some(Kind::Pad);
    }
    if part(&["lead", "flute", "whistle", "recorder", "guitar", "sax", "trumpet", "clarinet", "piano", "oboe", "violin", "brass", "horn", "bell", "chime", "pluck", "pizz", "solo", "marimba", "vibra", "xylo", "harp", "synth", "melody", "arp"])
        || word(&["gtr", "pno", "ep", "keys", "sqr", "saw", "tri"])
    {
        return Some(Kind::Lead);
    }
    None
}

/// Kind guessed from how an instrument is used and how it sounds
pub fn kind_from_usage(x: &Usage) -> (Kind, f32) {
    let distinct = x.pitches.iter().filter(|&&c| c > 0).count();
    let fixed = x.top_share >= 0.9 || (distinct <= 3 && x.top_share >= 0.5);
    let (noisy, percussive, low) = match x.sound {
        Some(s) => (
            // a loop that repeats only loosely can still be a tone (chip basses)
            s.periodic < if s.seconds.is_some() { 0.6 } else { 0.5 },
            matches!(s.seconds, Some(t) if t < 1.0) && s.decay < 0.6,
            s.pitch.map(|p| p < 37.0),
        ),
        None => (false, x.looped == Some(false) && x.hold < 4.0, None),
    };
    if fixed && (noisy || percussive) {
        return (Kind::Drums, if noisy && percussive { 0.8 } else { 0.6 });
    }
    if noisy {
        return (Kind::Other, 0.4);
    }
    if x.chord >= 0.3 && x.hold >= 8.0 {
        return (Kind::Pad, 0.7);
    }
    if !fixed && x.sound.is_some_and(|s| s.attack >= 0.25 && s.seconds.is_none()) {
        // fades in slowly and lasts: a pad even when it plays one line
        return (Kind::Pad, 0.6);
    }
    if fixed && low == Some(true) && x.on_beat >= 0.75 {
        // one low tone on the beats: a kick or a tom
        return (Kind::Drums, 0.5);
    }
    if !fixed && x.chord < 0.2 && low == Some(true) {
        return (Kind::Bass, 0.6);
    }
    if fixed {
        return (Kind::Other, 0.3);
    }
    (Kind::Lead, 0.5)
}

/// One guess per instrument: index = instrument number (0 and unused ones: Other, 0)
#[derive(Clone, Copy, Debug)]
pub struct Guess {
    pub kind: Kind,
    /// 0..1
    pub confidence: f32,
    pub by_name: bool,
}

pub fn classify(pl: &dyn Player) -> Vec<Guess> {
    let u = usage(pl);
    let mut out: Vec<Guess> = u
        .iter()
        .enumerate()
        .map(|(i, x)| {
            if i == 0 || x.notes == 0 {
                return Guess { kind: Kind::Other, confidence: 0.0, by_name: false };
            }
            let (k, c) = kind_from_usage(x);
            match kind_from_name(&pl.sample_info(i as i32 - 1).name) {
                Some(n) => Guess { kind: n, confidence: if n == k { 0.95 } else { 0.8 }, by_name: true },
                None => Guess { kind: k, confidence: c, by_name: false },
            }
        })
        .collect();
    // no bass found by sound? the lowest written melodic line, if clearly below the rest
    if !out.iter().any(|g| g.kind == Kind::Bass) {
        let mel: Vec<usize> = (1..u.len()).filter(|&i| out[i].kind == Kind::Lead && !out[i].by_name && u[i].chord < 0.2).collect();
        if let Some(&lo) = mel.iter().min_by(|&&a, &&b| u[a].mean.total_cmp(&u[b].mean)) {
            let others: Vec<f32> = (1..u.len()).filter(|&i| i != lo && u[i].notes > 0 && matches!(out[i].kind, Kind::Lead | Kind::Pad)).map(|i| u[i].mean).collect();
            if !others.is_empty() && others.iter().all(|&m| m - u[lo].mean >= 7.0) {
                out[lo] = Guess { kind: Kind::Bass, confidence: 0.4, by_name: false };
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(kind_from_name("bass drum"), Some(Kind::Drums));
        assert_eq!(kind_from_name("Bass Dr"), Some(Kind::Drums));
        assert_eq!(kind_from_name("Slap bass"), Some(Kind::Bass));
        assert_eq!(kind_from_name("HH open"), Some(Kind::Drums));
        assert_eq!(kind_from_name("Slow Strings 1"), Some(Kind::Pad));
        assert_eq!(kind_from_name("Flute (TG16)"), Some(Kind::Lead));
        assert_eq!(kind_from_name("Her heart is cold"), None);
        assert_eq!(kind_from_name("Composed By: DrOZerix"), None);
        // "hat" only as a word, not inside "that" / "what"
        assert_eq!(kind_from_name("that's all"), None);
    }

    #[test]
    fn tone_and_noise() {
        let rate = 8363.0;
        let tone: Vec<f32> = (0..8000).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 110.0 / rate).sin()).collect();
        let mut seed = 1u32;
        let noise: Vec<f32> = (0..8000)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                (seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
            })
            .collect();
        // written C-4 plays at 8363 Hz (XM), so the 110 Hz tone sounds at A-2 (33)
        let w = Wave { data: tone, looped: Some((0, 8000)), ref_pitch: 48.0, ref_rate: rate, env: None };
        let s = sound(&w, 48, 48.0, 50.0).unwrap();
        assert!(s.periodic > 0.95, "{s:?}");
        assert!((s.pitch.unwrap() - 33.0).abs() < 0.3, "{s:?}");
        let w = Wave { data: noise, looped: None, ref_pitch: 48.0, ref_rate: rate, env: None };
        let s = sound(&w, 48, 48.0, 50.0).unwrap();
        assert!(s.periodic < 0.3, "{s:?}");
    }

    fn looped_tone() -> Wave {
        let data = (0..8000).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 55.0 / 8363.0).sin()).collect();
        Wave { data, looped: Some((0, 8000)), ref_pitch: 48.0, ref_rate: 8363.0, env: None }
    }

    #[test]
    fn envelopes() {
        // full, then down to 0 in 10 ticks: at 50 ticks a second it is quiet after ~0.18 s
        let mut w = looped_tone();
        w.env = Some(VolumeEnvelope { points: vec![(0, 1.0), (10, 0.0)], holds: false });
        let s = sound(&w, 48, 48.0, 50.0).unwrap();
        assert!((s.seconds.unwrap() - 0.184).abs() < 0.01, "{s:?}");
        assert!(s.decay < 0.4, "{s:?}");
        // the same with a sustain point lasts as long as the note
        w.env = Some(VolumeEnvelope { points: vec![(0, 1.0), (10, 0.0)], holds: true });
        assert_eq!(sound(&w, 48, 48.0, 50.0).unwrap().seconds, None);
        // an envelope that stays up does not end the sound either
        w.env = Some(VolumeEnvelope { points: vec![(0, 1.0), (10, 0.5)], holds: false });
        assert_eq!(sound(&w, 48, 48.0, 50.0).unwrap().seconds, None);
        // a slow fade-in: loudest after 25 ticks = 0.5 s
        w.env = Some(VolumeEnvelope { points: vec![(0, 0.0), (25, 1.0)], holds: true });
        assert!((sound(&w, 48, 48.0, 50.0).unwrap().attack - 0.5).abs() < 1e-3);
    }

    fn played(pitches: &[(i32, u32)], sound: Sound) -> Usage {
        let mut u = Usage { pitches: vec![0; 121], min: 120, max: 0, on_beat: 1.0, hold: 4.0, channels: 1, looped: Some(true), sound: Some(sound), ..Default::default() };
        let mut sum = 0.0;
        for &(p, n) in pitches {
            u.pitches[p as usize] += n;
            u.notes += n;
            u.min = u.min.min(p);
            u.max = u.max.max(p);
            sum += (p * n as i32) as f32;
        }
        u.mean = sum / u.notes as f32;
        u.top_share = *u.pitches.iter().max().unwrap() as f32 / u.notes as f32;
        u
    }

    #[test]
    fn envelope_decides() {
        // a low looped tone on one pitch: cut short by its envelope it is a drum ...
        let short = Sound { periodic: 0.95, pitch: Some(30.0), seconds: Some(0.2), decay: 0.1, attack: 0.0 };
        assert_eq!(kind_from_usage(&played(&[(48, 40)], short)).0, Kind::Drums);
        // ... held, on a tune of several pitches, a bass
        let held = Sound { seconds: None, decay: 1.0, ..short };
        assert_eq!(kind_from_usage(&played(&[(48, 20), (51, 10), (53, 10), (55, 10)], held)).0, Kind::Bass);
        // fading in slowly and held: a pad
        let swell = Sound { pitch: Some(60.0), attack: 0.5, ..held };
        assert_eq!(kind_from_usage(&played(&[(60, 20), (62, 10), (64, 10), (67, 10)], swell)).0, Kind::Pad);
    }

    /// A 4-channel MOD: instruments 1 and 2 play the same looped tone and the same held notes
    /// (every 8 rows, channel 1 and 2), instrument 1 with an arpeggio (037) on each.
    fn arp_mod() -> Vec<u8> {
        let mut m = vec![0u8; 20];
        m[..3].copy_from_slice(b"arp");
        for s in 0..31 {
            let mut h = [0u8; 30];
            if s < 2 {
                h[..4].copy_from_slice(if s == 0 { b"aaaa" } else { b"bbbb" });
                h[23] = 16; // length 16 words = 32 bytes, one cycle
                h[25] = 64;
                h[29] = 16; // looped whole
            }
            m.extend_from_slice(&h);
        }
        m.push(1); // song length
        m.push(127);
        m.extend_from_slice(&[0u8; 128]);
        m.extend_from_slice(b"M.K.");
        let periods = [428u16, 381, 339, 320, 285, 254, 226, 214];
        for row in 0..64 {
            for ch in 0..4 {
                let mut cell = [0u8; 4];
                if ch < 2 && row % 8 == 0 {
                    let per = periods[(row / 8) % 8];
                    let ins = ch as u8 + 1;
                    cell[0] = (ins & 0xF0) | (per >> 8) as u8;
                    cell[1] = per as u8;
                    cell[2] = (ins & 0x0F) << 4;
                    if ch == 0 {
                        cell[3] = 0x37; // arpeggio 0 3 7
                    }
                } else if ch == 0 && row % 8 != 7 {
                    cell[3] = 0x37; // the arpeggio goes on while the note is held
                }
                m.extend_from_slice(&cell);
            }
        }
        for _ in 0..2 {
            m.extend((0..32).map(|k| ((k as f32 / 32.0 * std::f32::consts::TAU).sin() * 100.0) as i8 as u8));
        }
        m
    }

    #[test]
    fn arpeggios_are_chords() {
        let pl = modplay::player::load_any(&arp_mod(), 48000, 20).unwrap();
        let u = usage(pl.as_ref());
        assert_eq!(u[1].notes, 8);
        assert_eq!(u[1].arp, 1.0);
        assert_eq!(u[1].chord, 1.0);
        assert_eq!(u[2].arp, 0.0);
        assert_eq!(u[2].chord, 0.0);
        let g = classify(pl.as_ref());
        // held notes as arpeggio chords: a pad; the same notes alone: a line
        assert_eq!(g[1].kind, Kind::Pad, "{:?}", u[1]);
        assert_eq!(g[2].kind, Kind::Lead, "{:?}", u[2]);
    }
}
