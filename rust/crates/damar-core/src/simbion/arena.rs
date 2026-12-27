//! Single opt-in offline Godot scene. IPC carries timestamp-free PCM, no scores.
use super::*;
use std::io::{BufRead, BufReader};
pub(super) fn play(i: &Intent, work: &Path) -> Result<(Value, Vec<&'static str>)> {
    create(
        &work.join("arena.gd"),
        include_bytes!("../../../../../scripts/simbion/arena.gd"),
    )?;
    let mut cmd = cmd_new("/usr/local/bin/godot");
    cmd.current_dir(work)
        .args([
            "--headless",
            "--audio-driver",
            "Dummy",
            "--max-fps",
            "500",
            "--script",
            "arena.gd",
            "--",
        ])
        .arg(work)
        .args(["128", "ramp", "27"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = i.send(|| cmd.spawn().map_err(|_| "GODOT_START".into()))?;
    let clock = Instant::now();
    let mut detector = rhythm::Onsets::default();
    let mut times = vec![];
    let (tx, rx) = std::sync::mpsc::sync_channel(16);
    let stream = child.stdout.take().ok_or("NO_SIGNAL")?;
    let reader = std::thread::spawn(move || {
        for line in BufReader::new(stream)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if let Some(raw) = line.strip_prefix("pcm ") {
                if raw.len() != 128 || !raw.is_ascii() {
                    continue;
                }
                let mut samples = [0; 32];
                for (n, frame) in samples.iter_mut().enumerate() {
                    let Ok(x) = u16::from_str_radix(&raw[n * 4..n * 4 + 4], 16) else {
                        return;
                    };
                    *frame = x.swap_bytes() as i16;
                }
                if tx
                    .send((clock.elapsed().as_micros() as u64, samples))
                    .is_err()
                {
                    break;
                }
            }
        }
    });
    let result = (|| -> Result<()> {
        let mut check = Instant::now();
        loop {
            if check.elapsed() > Duration::from_millis(12) {
                i.check()?;
                check = Instant::now()
            }
            if let Ok((rx_us, pcm)) = rx.recv_timeout(Duration::from_millis(5)) {
                if clock.elapsed().as_micros().saturating_sub(rx_us as u128) > 20000 {
                    continue;
                }
                if let Some((seq, next)) = detector.detect(rx_us, &pcm, true) {
                    let decision = clock.elapsed().as_micros();
                    // A transient input is never replayed after restart. Keep
                    // fsync on durable action records, not on the audio path.
                    File::create_new(work.join("input.tmp"))
                        .and_then(|mut file| file.write_all(seq.to_string().as_bytes()))
                        .map_err(|_| "INPUT_STAGE")?;
                    i.send(|| {
                        if clock.elapsed().as_micros().saturating_sub(rx_us as u128) > 20000 {
                            return Err("STALE_SIGNAL".into());
                        }
                        fs::rename(work.join("input.tmp"), work.join("input"))
                            .map_err(|_| "INPUT".into())
                    })?;
                    times.push(json!([
                        seq,
                        rx_us,
                        decision,
                        clock.elapsed().as_micros(),
                        next
                    ]));
                }
            }
            if let Some(code) = child.try_wait().map_err(|_| "DISCONNECTED")? {
                return if code.success() {
                    Ok(())
                } else {
                    Err("GAME_ABORTED".into())
                };
            }
        }
    })();
    drop(rx);
    if result.is_err() {
        let _ = child.kill();
    }
    let _ = child.wait();
    reader.join().map_err(|_| "AUDIO_PIPE")?;
    result?;
    // The scorer's output is not opened during play.
    let truth = editor::load_report(work, "truth.json")?;
    let events = truth["events"].as_array().ok_or("NO_SCORE")?;
    if events.len() != 128
        || times.len() != 128
        || truth["beats"] != 128
        || truth["unanswered"] != json!([])
    {
        return Err("MISMATCH".into());
    }
    let mut deltas = vec![];
    for event in events.iter().skip(8) {
        let delay = event[1]
            .as_u64()
            .and_then(|t| t.checked_sub(event[0].as_u64()?))
            .ok_or("INVALID_CLOCK")?;
        deltas.push(delay)
    }
    deltas.sort_unstable();
    let hits = deltas.iter().filter(|d| **d <= 20000).count();
    create(
        &work.join("timing.json"),
        json!(times).to_string().as_bytes(),
    )?;
    if hits < 108 {
        return Err("MISMATCH".into());
    }
    Ok((
        json!({"objects":["score","timing"],"hits":hits,"targets":120,"p95_us":deltas[113],
        "p99_us":deltas[118],"scoring":"Godot input, headless, no physical device"}),
        vec!["truth.json", "timing.json"],
    ))
}
