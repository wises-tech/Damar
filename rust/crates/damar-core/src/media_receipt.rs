//! Binding and explicit recovery of pre-hash jobs. The historical bytes
//! cannot be recovered. A recheck approves only the currently examined copy.
use super::*;
use serde_json::{json, Value};
const LIMIT: u64 = 256 * 1024 * 1024;
pub(super) fn bytes(path: &Path) -> Result<Vec<u8>, String> {
    let m = path.symlink_metadata().map_err(|_| "MEDIA_UNAVAILABLE")?;
    if !m.is_file() || m.len() > LIMIT {
        return Err("MEDIA_UNSAFE_OR_LARGE".into());
    }
    let mut data = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(LIMIT + 1).read_to_end(&mut data))
        .map_err(|_| "MEDIA_READ")?;
    if data.len() as u64 != m.len() {
        return Err("MEDIA_CHANGED".into());
    }
    Ok(data)
}
pub(super) fn view(mut job: Value) -> Value {
    if job["status"] == "completed"
        && (job["artifact_version"] != 1
            || !job["output_sha256"].is_string()
            || job["verification"]["sha256"] != job["output_sha256"]
            || job["verification"]["dnoi"]["verified"] != true)
    {
        job["status"] = json!("recheck_required");
        job["download_url"] = Value::Null;
    }
    job
}
pub(super) fn recheck(id: &str) -> Result<Value, String> {
    let job = media_job_get(id)?;
    if job["status"] != "recheck_required"
        || !job["output_sha256"].is_null()
        || !job["artifact_version"].is_null()
    {
        return Err("NOT_A_LEGACY_JOB".into());
    }
    let mut target = json!({"width":job["width"],"height":job["height"]});
    let ext = match job["kind"].as_str() {
        Some("text-to-image") => "jpg",
        Some("text-to-video" | "image-to-video") => {
            target["durationMs"] = json!(job["duration_sec"]
                .as_u64()
                .and_then(|s| s.checked_mul(1000))
                .ok_or("DURATION_REQUIRED")?);
            "mp4"
        }
        _ => return Err("UNKNOWN_KIND".into()),
    };
    let dir = data_dir().join("media");
    let file = dir.join(format!("{id}.{ext}"));
    let payload = bytes(&file)?;
    if (ext == "mp4" && !media_mp4_valid(&payload))
        || (ext == "jpg" && !payload.starts_with(&[0xff, 0xd8]))
    {
        return Err("MEDIA_KIND_MISMATCH".into());
    }
    let digest = media_digest(&payload);
    let check = dnoi::runtime::export(&dir, &file, target, &digest);
    if check["dnoi"]["verified"] != true {
        return Err("LEGACY_VERSION_NOT_VERIFIED".into());
    }
    let _guard = media_lock().lock().map_err(|_| "MEDIA_LOCK")?;
    let mut jobs = media_jobs_load();
    let entry = jobs
        .iter_mut()
        .find(|j| j["id"] == id)
        .ok_or("JOB_DISAPPEARED")?;
    if view(entry.clone()) != job || bytes(&file)? != payload {
        return Err("ARTIFACT_CHANGED".into());
    }
    entry["verification"] = check;
    entry["output_sha256"] = json!(digest);
    entry["artifact_version"] = json!(1);
    entry["output_bytes"] = json!(payload.len());
    entry["rechecked_ms"] = json!(now_ms());
    entry["download_url"] = json!(format!("/api/media/output/{id}.{ext}"));
    atomic_write(
        &media_jobs_path(),
        &serde_json::to_vec(&jobs).map_err(|_| "MEDIA_ENCODE")?,
    )?;
    Ok(json!({"id":id,"receipt":{"verified":true,"scope":"current_copy_only","sha256":digest}}))
}
pub(super) fn cancel(id: &str) -> Result<Value, String> {
    let job = media_job_get(id)?;
    if job["status"] != "running" || job["kind"] != "text-to-video" {
        return Err("NOT_RUNNING".into());
    }
    let signal = data_dir().join("media").join(format!("{id}.cancel"));
    fs::File::create_new(signal).map_err(|_| "CANCEL_NOT_ACCEPTED")?;
    Ok(json!({"id":id,"receipt":{"verified":null,"scope":"cancel_requested","retry":false}}))
}
