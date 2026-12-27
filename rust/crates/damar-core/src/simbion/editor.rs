use super::*;
type Evidence = (Value, Vec<&'static str>);
fn require(ok: bool) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err("MISMATCH".into())
    }
}
pub(super) fn load_report(d: &Path, file: &str) -> Result<Value> {
    serde_json::from_slice(&read(&d.join(file), 65536)?).map_err(|_| "INVALID_JSON".into())
}
pub(super) fn perform(i: &Intent, d: &Path) -> Result<Evidence> {
    match i.app.as_str() {
        "document" => document(d),
        "subtitle" => subtitle(i, d),
        "photo" => photo(i, d),
        "video" => video(i, d),
        _ => Err("UNSUPPORTED".into()),
    }
}
fn document(d: &Path) -> Result<Evidence> {
    let mut before = load_report(d, "scene.json")?;
    require(before["take"] == 1)?;
    let src = String::from_utf8(read(&d.join("scene.json"), 65536)?).map_err(|_| "UTF8")?;
    let mut positions = src.match_indices("\"take\":1");
    let pos = positions.next().ok_or("NO_SYMBOL")?.0 + 7;
    require(positions.next().is_none())?;
    let mut bytes = src.as_bytes().to_vec();
    bytes[pos] = b'2';
    before["take"] = json!(2);
    create(&d.join("edited.json"), &bytes)?;
    require(
        load_report(d, "edited.json")? == before && read(&d.join("edited.json"), 65536)? == bytes,
    )?;
    Ok((
        json!({"objects":["edited.json","/take"],"utf8_byte":pos,"utf16":src[..pos].encode_utf16().count(),"changed_bytes":1}),
        vec!["edited.json"],
    ))
}
pub(super) fn replacement(src: &str, number: u64, new_text: &str) -> Result<(String, usize, bool)> {
    if src.contains('\r') || !src.ends_with('\n') || cognition_v5::timings(src.as_bytes()).is_none()
    {
        return Err("EXPECTED_UTF8_LF_SRT".into());
    }
    let mut lines: Vec<_> = src.split_terminator('\n').collect();
    let matches: Vec<_> = lines
        .iter()
        .enumerate()
        .filter(|(n, line)| {
            (*n == 0 || lines[n - 1].is_empty()) && line.parse::<u64>().ok() == Some(number)
        })
        .map(|(n, _)| n + 2)
        .collect();
    if matches.len() != 1 {
        return Err("CUE_NOT_UNIQUE".into());
    }
    let row = matches[0];
    if lines
        .get(row)
        .is_none_or(|line| line.is_empty() || *line == new_text)
        || lines.get(row + 1).is_some_and(|v| !v.is_empty())
    {
        return Err("EXPECTED_ONE_CHANGED_LINE".into());
    }
    lines[row] = new_text;
    Ok((
        format!("{}\n", lines.join("\n")),
        row + 1,
        row + 1 < lines.len(),
    ))
}
fn subtitle(i: &Intent, d: &Path) -> Result<Evidence> {
    let src = String::from_utf8(read(&d.join("captions.srt"), 1_000_000)?).map_err(|_| "UTF8")?;
    let (cue, text) = i.edit.as_ref().ok_or("NO_EDIT")?;
    let (expected, line, insert_newline) = replacement(&src, *cue, text)?;
    let scratch = d.join("caption.input");
    i.send(|| create(&scratch, text.as_bytes()))?;
    let result = i.run(
        d,
        "python3",
        &[
            "-I",
            "-c",
            include_str!("terminal.py"),
            "24",
            &line.to_string(),
            if insert_newline { "1" } else { "0" },
        ],
        None,
    );
    let _ = fs::remove_file(scratch);
    result?;
    require(read(&d.join("captions.srt"), 1_010_000)? == expected.as_bytes())?;
    Ok((
        json!({"objects":["captions.srt",format!("cue-{cue}")],"input":"private tty","timing_checked":true}),
        vec!["captions.srt"],
    ))
}
fn photo(i: &Intent, d: &Path) -> Result<Evidence> {
    require(read(&d.join("photo.png"), LIMIT)?.starts_with(b"\x89PNG\r\n\x1a\n"))?;
    for (op, svg, out, raw) in [
        ("compose", "cover.svg", "cover.png", "cover.rgba"),
        ("revise", "updated.svg", "updated.png", "updated.rgba"),
    ] {
        i.run(
            d,
            "python3",
            &["-I", "-c", include_str!("photo.py"), op],
            None,
        )?;
        i.run(
            d,
            "inkscape",
            &[svg, &format!("--export-filename={out}")],
            None,
        )?;
        i.run(
            d,
            "ffmpeg",
            &[
                "-nostdin", "-v", "error", "-xerror", "-i", out, "-pix_fmt", "rgba", "-threads",
                "1", "-f", "rawvideo", raw,
            ],
            None,
        )?;
    }
    let svg = String::from_utf8(read(&d.join("cover.svg"), LIMIT)?).map_err(|_| "SVG")?;
    require(
        svg.matches("groupmode=\"layer\"").count() == 2
            && svg.contains("mask=\"url(#crop)\"")
            && svg
                .replacen("Damar / Semarang", "Damar / Jakarta", 1)
                .as_bytes()
                == read(&d.join("updated.svg"), LIMIT)?,
    )?;
    let a = read(&d.join("cover.rgba"), LIMIT)?;
    let b = read(&d.join("updated.rgba"), LIMIT)?;
    require(
        a.len() == 320 * 180 * 4
            && a.len() == b.len()
            && a[3] == 0
            && a[320 * 4 * 90 + 640 + 3] == 255,
    )?;
    let mut changed = 0;
    for (n, (p, q)) in a.chunks_exact(4).zip(b.chunks_exact(4)).enumerate() {
        if p != q {
            require((116..162).contains(&(n / 320)) && (20..246).contains(&(n % 320)))?;
            changed += 1;
        }
    }
    require(changed > 10)?;
    Ok((
        json!({"objects":["photo","crop","caption","title"],"changed_in_caption":changed}),
        vec!["cover.svg", "updated.svg", "cover.png", "updated.png"],
    ))
}
pub(super) fn project(a: &Value, b: &Value) -> Result<()> {
    let tracks = &a["objects"];
    require(
        a["fps"] == 30.0
            && a["start"] == 1
            && a["end"] == 450
            && tracks.as_object().is_some_and(|m| m.len() == 7),
    )?;
    require(
        tracks["pulse"]
            == json!({"kind":"SOUND","channel":2,"source":"pulse.wav","start":1,"end":451,"mute":false}),
    )?;
    for k in 1..=3 {
        let start = 1 + (k - 1) * 150;
        require(
            tracks[format!("clip-{k}")]
                == json!({"kind":"MOVIE","channel":1,"mute":false,
            "start":start,"end":start+150,"offset":15.0,"source":format!("{k}.mp4"),"gain":0.92,"fade":[0.0,1.0,0.0]}),
        )?;
        require(
            tracks[format!("title-{k}")]
                == json!({"kind":"TEXT","channel":3,"mute":false,
            "start":start,"end":start+150,"text":format!("Damar   /   0{k}")}),
        )?;
    }
    let mut expected = a.clone();
    expected["objects"]["clip-2"]["gain"] = json!(1.05);
    require(&expected == b)
}
pub(super) fn validate_streams(probe: &Value, pcm: &[u8], reference: &[u8]) -> Result<Vec<f64>> {
    let streams = probe["streams"].as_array().ok_or("NO_STREAM")?;
    require(
        streams.len() == 2
            && streams.iter().any(|s| s["codec_type"] == "audio")
            && streams.iter().any(|s| {
                s["codec_type"] == "video"
                    && s["width"] == 320
                    && s["height"] == 180
                    && s["avg_frame_rate"] == "30/1"
                    && s["nb_read_frames"] == "450"
                    && s["duration"]
                        .as_str()
                        .and_then(|x| x.parse::<f64>().ok())
                        .is_some_and(|n| (n - 15.0).abs() < 0.001)
            }),
    )?;
    require((240000..242000).contains(&pcm.len()) && reference.len() >= 240000)?;
    let mut times = vec![];
    for (block, samples) in pcm[..240000].chunks_exact(80000).enumerate() {
        let sample = samples
            .chunks_exact(2)
            .position(|p| i16::from_le_bytes([p[0], p[1]]).unsigned_abs() > 3000)
            .ok_or("MISMATCH")?;
        let expected = reference[block * 80000..(block + 1) * 80000]
            .chunks_exact(2)
            .position(|p| i16::from_le_bytes([p[0], p[1]]).unsigned_abs() > 3000)
            .ok_or("MISMATCH")?;
        require(sample.abs_diff(expected) * 30 <= 8000)?;
        times.push(block as f64 * 5.0 + sample as f64 / 8000.0);
    }
    Ok(times)
}
fn video(i: &Intent, d: &Path) -> Result<Evidence> {
    let blender = |op: &str| {
        i.run(
            d,
            "blender",
            &[
                "-b",
                "--factory-startup",
                "--disable-autoexec",
                "-t",
                "2",
                "--python-exit-code",
                "1",
                "--python-expr",
                include_str!("video.py"),
                "--",
                op,
                d.to_str().ok_or("PATH")?,
            ],
            None,
        )
    };
    blender("assemble")?;
    let original = hash(&read(&d.join("project.blend"), LIMIT)?);
    for op in ["read", "revise", "reopen"] {
        blender(op)?;
    }
    let a = load_report(d, "read.json")?;
    project(&a, &load_report(d, "reopen.json")?)?;
    require(hash(&read(&d.join("project.blend"), LIMIT)?) == original)?;
    blender("render")?;
    i.run(
        d,
        "ffprobe",
        &[
            "-v",
            "error",
            "-count_frames",
            "-show_entries",
            "stream=codec_type,nb_read_frames,avg_frame_rate,duration,width,height",
            "-of",
            "json",
            "result.mp4",
        ],
        Some("probe.json"),
    )?;
    // Decode both streams completely. Failure anywhere rejects the export.
    i.run(
        d,
        "ffmpeg",
        &[
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-i",
            "result.mp4",
            "-map",
            "0:v:0",
            "-f",
            "null",
            "-",
            "-map",
            "0:a:0",
            "-ar",
            "8000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "pulse.pcm",
        ],
        None,
    )?;
    let probe = load_report(d, "probe.json")?;
    i.run(
        d,
        "ffmpeg",
        &[
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file",
            "-format_whitelist",
            "wav",
            "-i",
            "pulse.wav",
            "-t",
            "15",
            "-ar",
            "8000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "source.pcm",
        ],
        None,
    )?;
    let pulses = validate_streams(
        &probe,
        &read(&d.join("pulse.pcm"), 300000)?,
        &read(&d.join("source.pcm"), 300000)?,
    )?;
    let names = a["objects"]
        .as_object()
        .ok_or("MISSING_TRACKS")?
        .keys()
        .collect::<Vec<_>>();
    Ok((
        json!({"editor":a["version"],"objects":names,"streams":probe["streams"],"pulse_s":pulses,"revision_delta":"clip-2.gain"}),
        vec![
            "project.blend",
            "revision.blend",
            "result.mp4",
            "read.json",
            "reopen.json",
            "probe.json",
        ],
    ))
}
