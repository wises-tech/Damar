//! Compile with rustc --edition=2021 -O scripts/simbion/play.rs -o /tmp/damar-play
#[path = "../../rust/crates/damar-core/src/simbion/rhythm.rs"]
mod rhythm;
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    time::Instant,
};
fn main() {
    let args: Vec<_> = std::env::args().collect();
    let root = std::path::Path::new(&args[1]);
    fs::create_dir(root).unwrap();
    let dir = root.canonicalize().unwrap();
    let mut trace = fs::File::create_new(dir.join("controller.csv")).unwrap();
    writeln!(trace, "id,rx_us,decision_us,sent_us,next_prediction_us").unwrap();
    let mut game = Command::new("godot")
        .args([
            "--headless",
            "--audio-driver",
            "Dummy",
            "--max-fps",
            "500",
            "--script",
            "scripts/simbion/arena.gd",
            "--",
        ])
        .arg(&dir)
        .args(&args[2..])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let clock = Instant::now();
    let mut controller = rhythm::Onsets::default();
    for msg in BufReader::new(game.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok)
    {
        let Some(hex) = msg.strip_prefix("pcm ") else {
            continue;
        };
        let rx = clock.elapsed().as_micros() as u64;
        if hex.len() != 128 || !hex.is_ascii() {
            continue;
        }
        let mut pcm = [0i16; 32];
        for (i, v) in pcm.iter_mut().enumerate() {
            *v = u16::from_str_radix(&hex[4 * i..4 * i + 4], 16)
                .unwrap()
                .swap_bytes() as i16;
        }
        if let Some((id, next)) = controller.detect(rx, &pcm, true) {
            let decide = clock.elapsed().as_micros();
            fs::write(dir.join("input.tmp"), id.to_string()).unwrap();
            fs::rename(dir.join("input.tmp"), dir.join("input")).unwrap();
            writeln!(
                trace,
                "{id},{rx},{decide},{},{}",
                clock.elapsed().as_micros(),
                next.unwrap_or(0)
            )
            .unwrap();
        }
    }
    assert!(game.wait().unwrap().success());
    assert!(dir.join("truth.json").is_file());
}
