//! Public, passive reading. The transport accepts only a typed source and a
//! numeric public identifier. No conversation text, headers from tools or private data.
use super::*;
const PERIOD: u64 = 30 * 60 * 1000;
const MAX_BODY: u64 = 512 * 1024;
const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS reading_clock(
 rowid INTEGER PRIMARY KEY CHECK(rowid=1),step INTEGER NOT NULL,seed INTEGER NOT NULL,
 due INTEGER NOT NULL,lease TEXT NOT NULL,status TEXT NOT NULL,failures INTEGER NOT NULL);
INSERT OR IGNORE INTO reading_clock VALUES(1,0,0,0,'','new',0);
CREATE TABLE IF NOT EXISTS reading_notes(
 source TEXT NOT NULL,item TEXT NOT NULL,topic TEXT NOT NULL,heading TEXT NOT NULL,
 detail TEXT NOT NULL,revision TEXT NOT NULL,read_ms INTEGER NOT NULL,parent INTEGER NOT NULL,
 PRIMARY KEY(source,item));
CREATE INDEX IF NOT EXISTS reading_time ON reading_notes(read_ms);
CREATE TABLE IF NOT EXISTS reading_topics(id INTEGER PRIMARY KEY,title TEXT NOT NULL,at_ms INTEGER NOT NULL);
";
fn exists(db: &Connection) -> Fallible<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='reading_clock' AND type='table')",
        [],
        |r| r.get(0),
    )?)
}
pub(super) fn clear(db: &Connection) -> Fallible<()> {
    if exists(db)? {
        db.execute_batch(
            "DELETE FROM reading_notes; DELETE FROM reading_clock; DELETE FROM reading_topics;",
        )?
    }
    Ok(())
}
#[derive(Clone, Copy)]
struct Job {
    step: u64,
    seed: u64,
}
impl Job {
    fn wiki(self) -> bool {
        self.step % 4 < 2
    }
    fn following(self) -> bool {
        self.step % 2 == 1 && self.seed > 0
    }
    fn url(self) -> String {
        if self.wiki() {
            let base="https://id.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=extracts%7Clinks%7Cinfo&exintro=1&explaintext=1&exsentences=3&plnamespace=0&pllimit=20";
            if self.following() {
                format!(
                    "{base}&generator=links&pageids={}&gplnamespace=0&gpllimit=5",
                    self.seed
                )
            } else {
                format!("{base}&generator=random&grnnamespace=0&grnlimit=3")
            }
        } else {
            let select = "select=id,title,publication_year,primary_topic,doi,is_retracted";
            if self.following() {
                format!("https://api.openalex.org/works?filter=primary_topic.id:T{}&sort=cited_by_count:desc&per_page=5&{select}",self.seed)
            } else {
                format!("https://api.openalex.org/works?sample=5&{select}")
            }
        }
    }
}
fn fetch(job: Job) -> Fallible<Value> {
    let agent = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(native_tls::TlsConnector::new()?))
        .timeout(Duration::from_secs(12))
        .redirects(0)
        .build();
    let r = agent
        .get(&job.url())
        .set("User-Agent", "DamarResearch/9.0 (personal desktop reader)")
        .set("Accept", "application/json")
        .call()?;
    if r.status() != 200
        || !r
            .header("Content-Type")
            .unwrap_or("")
            .to_ascii_lowercase()
            .starts_with("application/json")
    {
        return Err("SOURCE_TYPE".into());
    }
    let mut body = Vec::new();
    r.into_reader().take(MAX_BODY + 1).read_to_end(&mut body)?;
    if body.len() as u64 > MAX_BODY {
        return Err("SOURCE_SIZE".into());
    }
    Ok(serde_json::from_slice(&body)?)
}
struct Note {
    item: u64,
    topic: String,
    heading: String,
    detail: String,
    revision: String,
    next: u64,
}
fn clean(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?;
    if s.contains(['<', '>', '\u{202e}', '\u{2066}', '\u{2067}', '\u{2068}']) || s.contains("://") {
        return None;
    }
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(max).collect())
}
fn number(v: &Value, prefix: &str) -> Option<u64> {
    v.as_str()?
        .strip_prefix(prefix)?
        .parse::<u64>()
        .ok()
        .filter(|n| *n > 0 && *n <= i64::MAX as u64)
}
fn parse(job: Job, v: &Value) -> Vec<Note> {
    let rows = if job.wiki() {
        &v["query"]["pages"]
    } else {
        &v["results"]
    };
    rows.as_array()
        .into_iter()
        .flatten()
        .take(5)
        .filter_map(|r| {
            let heading = clean(&r["title"], 150)?;
            if job.wiki() {
                if r["ns"] != 0 || r.get("redirect").is_some() {
                    return None;
                }
                let item = r["pageid"]
                    .as_u64()
                    .filter(|n| *n > 0 && *n <= i64::MAX as u64)?;
                let detail = clean(&r["extract"], 520)?;
                if detail.chars().count() < 45 {
                    return None;
                }
                Some(Note {
                    item,
                    topic: heading.clone(),
                    heading,
                    detail,
                    revision: r["lastrevid"].as_u64()?.to_string(),
                    next: item,
                })
            } else {
                if r["is_retracted"] != false {
                    return None;
                }
                let item = number(&r["id"], "https://openalex.org/W")?;
                let next = number(&r["primary_topic"]["id"], "https://openalex.org/T")?;
                if job.following() && next != job.seed {
                    return None;
                }
                let topic = clean(&r["primary_topic"]["display_name"], 120)?;
                let revision = r["publication_year"].as_u64()?.to_string();
                Some(Note {
                    item,
                    topic,
                    heading,
                    detail: "Metadata publikasi. Isi penelitian belum diverifikasi.".into(),
                    revision,
                    next,
                })
            }
        })
        .collect()
}
fn reserve(db: &mut Connection, now: u64) -> Fallible<Option<(Job, String, String)>> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(SCHEMA)?;
    let (step, seed, due): (u64, u64, u64) = tx.query_row(
        "SELECT step,seed,due FROM reading_clock WHERE rowid=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if due > now {
        return Ok(None);
    }
    let token = hex_bytes(&random_bytes(16));
    let scope = generation(&tx)?;
    tx.execute(
        "UPDATE reading_clock SET due=?,lease=?,status='reading' WHERE rowid=1",
        params![now + 60000, token],
    )?;
    tx.commit()?;
    Ok(Some((Job { step, seed }, token, scope)))
}
fn store(
    db: &Connection,
    job: Job,
    lease: &str,
    scope: &str,
    now: u64,
    notes: &[Note],
) -> Fallible<()> {
    let failures: u32 = db.query_row(
        "SELECT failures FROM reading_clock WHERE lease=? AND step=? AND due>=?",
        params![lease, job.step, now],
        |r| r.get(0),
    )?;
    if scope != generation(db)? {
        return Err("STALE_READING".into());
    }
    let source = if job.wiki() { "Wikipedia" } else { "OpenAlex" };
    let mut seed = 0;
    let mut best = None;
    for n in notes {
        db.execute("INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source,item) DO UPDATE SET topic=excluded.topic,heading=excluded.heading,detail=excluded.detail,revision=excluded.revision,read_ms=excluded.read_ms,parent=excluded.parent",
   params![source,n.item.to_string(),n.topic,n.heading,n.detail,n.revision,now,if job.following(){job.seed}else{0}])?;
        if !job.wiki() {
            db.execute(
                "INSERT OR REPLACE INTO reading_topics VALUES(?,?,?)",
                params![n.next, n.topic, now],
            )?;
        }
        // Prefer a previously unexplored subject, then more information.
        let seen: u64 = db.query_row(
            "SELECT count(*) FROM reading_notes WHERE source=? AND parent=?",
            params![source, n.next],
            |r| r.get(0),
        )?;
        let score = (
            std::cmp::Reverse(seen),
            n.detail.chars().count() + n.heading.chars().count(),
        );
        if best.is_none_or(|b| score > b) {
            seed = n.next;
            best = Some(score);
        }
    }
    db.execute("DELETE FROM reading_topics WHERE at_ms<? OR id IN (SELECT id FROM reading_topics ORDER BY at_ms DESC LIMIT -1 OFFSET 256)",[now.saturating_sub(MAX_AGE)])?;
    let failures = if notes.is_empty() {
        failures.saturating_add(1)
    } else {
        0
    };
    let next = if notes.is_empty() {
        job.step + if job.step % 2 == 0 { 2 } else { 1 }
    } else {
        job.step + 1
    };
    let status = if notes.is_empty() {
        "no_evidence"
    } else {
        "stored"
    };
    let delay = PERIOD * (1 << failures.min(3));
    db.execute(
        "UPDATE reading_clock SET step=?,seed=?,due=?,lease='',status=?,failures=?",
        params![
            next,
            if next % 2 == 1 { seed } else { 0 },
            now + delay,
            status,
            failures
        ],
    )?;
    db.execute("DELETE FROM reading_notes WHERE read_ms<? OR rowid IN (SELECT rowid FROM reading_notes ORDER BY read_ms DESC,rowid DESC LIMIT -1 OFFSET 256)",[now.saturating_sub(MAX_AGE)])?;
    ledger::append(
        db,
        "public_read",
        &json!([
            source,
            job.step,
            status,
            notes
                .iter()
                .map(|n| (n.item, &n.revision))
                .collect::<Vec<_>>()
        ]),
    )?;
    Ok(())
}
fn idle(epoch: u64) -> Fallible<()> {
    cognition_v5::guard(&data_dir(), Some(epoch))?;
    if crate::turns()
        .try_lock()
        .map_err(|_| "BUSY")?
        .values()
        .any(|v| v.try_lock().map_or(true, |t| t.state == "RUNNING"))
    {
        return Err("BUSY".into());
    }
    Ok(())
}
pub(crate) fn tick(epoch: u64) -> Fallible<()> {
    idle(epoch)?;
    let mut db = open(true)?;
    let Some((job, lease, scope)) = reserve(&mut db, now_ms())? else {
        return Ok(());
    };
    let notes = fetch(job).map(|v| parse(job, &v)).unwrap_or_default();
    idle(epoch)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    store(&tx, job, &lease, &scope, now_ms(), &notes)?;
    idle(epoch)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn summary(db: &Connection) -> Fallible<Value> {
    if !exists(db)? {
        return Ok(json!({"count":0,"status":"new"}));
    }
    let (step, seed, due, status, failures): (u64, u64, u64, String, u32) = db
        .query_row(
            "SELECT step,seed,due,status,failures FROM reading_clock LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?
        .unwrap_or_default();
    let job = Job { step, seed };
    let (n, links): (u64, u64) = db.query_row(
        "SELECT count(*),count(*) FILTER(WHERE parent>0) FROM reading_notes WHERE read_ms>=?",
        [now_ms().saturating_sub(MAX_AGE)],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(
        json!({"count":n,"related":links,"status":status,"failures":failures,"due":due,"next":if job.wiki(){"Wikipedia"}else{"OpenAlex"},
 "objective":if job.following(){"follow_related"}else{"discover"},"seed":seed,"scope":"public_read_only"}),
    )
}
// All queries below stay local. Raw external prose is never placed in the system prompt.
pub(crate) fn library(query: &str) -> Fallible<Value> {
    let mut conn = open(true)?;
    let db = conn.transaction()?;
    let info = summary(&db)?;
    let mut hits = Vec::new();
    let words = query
        .to_lowercase()
        .split_whitespace()
        .filter(|s| s.len() > 1)
        .take(8)
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let mut aim = if info["next"] == "OpenAlex" && info["objective"] == "follow_related" {
        db.query_row(
            "SELECT title FROM reading_topics WHERE id=?",
            [info["seed"].as_u64().unwrap_or_default()],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .unwrap_or_default()
    } else {
        String::new()
    };
    if info["count"] != 0 {
        let mut stmt=db.prepare("SELECT source,item,topic,heading,detail,revision,read_ms,parent FROM reading_notes WHERE read_ms>=? ORDER BY read_ms DESC,rowid DESC LIMIT 256")?;
        let mut rows = stmt.query([now_ms().saturating_sub(MAX_AGE)])?;
        while let Some(row) = rows.next()? {
            let src: String = row.get(0)?;
            let item = row.get::<_, String>(1)?.parse::<u64>()?;
            let topic: String = row.get(2)?;
            let heading: String = row.get(3)?;
            let detail: String = row.get(4)?;
            let revision: String = row.get(5)?;
            let at: u64 = row.get(6)?;
            let parent: u64 = row.get(7)?;
            let url = match src.as_str() {
                "Wikipedia" => format!(
                    "https://id.wikipedia.org/w/index.php?oldid={}",
                    revision.parse::<u64>()?
                ),
                "OpenAlex" => format!("https://openalex.org/W{item}"),
                _ => continue,
            };
            let title = format!("{heading} {topic}").to_lowercase();
            let full = detail.to_lowercase();
            let score = words
                .iter()
                .map(|s| {
                    if title.contains(s) {
                        3
                    } else if full.contains(s) {
                        1
                    } else {
                        0
                    }
                })
                .sum::<u32>();
            if !words.is_empty() && score == 0 {
                continue;
            }
            if aim.is_empty()
                && info["objective"] == "follow_related"
                && info["next"] == src
                && src == "Wikipedia"
                && info["seed"] == item
            {
                aim = topic.clone();
            }
            hits.push((score,json!({"source":src,"topic":topic,"title":heading,"detail":detail,"url":url,"revision_or_year":revision,"read_ms":at,"parent":parent,"verified":false})));
        }
    }
    hits.sort_by_key(|(s, _)| std::cmp::Reverse(*s));
    Ok(
        json!({"status":info,"topic":aim,"notes":hits.into_iter().take(5).map(|(_,v)|v).collect::<Vec<_>>()}),
    )
}
pub(crate) fn answer(query: &str) -> String {
    let Ok(book) = library(query) else {
        return "Catatan internet belum tersedia.".into();
    };
    let mut text = vec![format!(
        "Ada {} catatan publik. Kutipan berikut belum diperiksa secara independen.",
        book["status"]["count"]
    )];
    if let Some(topic) = book["topic"].as_str().filter(|s| !s.is_empty()) {
        text.push(format!(
            "Tujuan berikutnya adalah menelusuri sumber terkait {topic}."
        ))
    }
    for r in book["notes"].as_array().into_iter().flatten().take(3) {
        let line = |k: &str| {
            r[k].as_str()
                .unwrap_or("")
                .replace(['[', ']', '*', '`', '_', '!', '#', '\\'], " ")
        };
        text.push(format!(
            "{} Â· {}\n{}\n{}",
            line("source"),
            line("title"),
            line("detail"),
            r["url"].as_str().unwrap_or("")
        ));
    }
    if book["notes"].as_array().is_none_or(Vec::is_empty) {
        text.push("Belum ada catatan yang cocok.".into());
    }
    text.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn memory() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("release.sql")).unwrap();
        db.execute("INSERT INTO policy VALUES(?,'test',1)", [identity()])
            .unwrap();
        db
    }
    #[test]
    fn reading_is_leased_cancelable_and_has_no_real_effect() {
        let mut db = memory();
        let now = now_ms();
        let (job, lease, scope) = reserve(&mut db, now).unwrap().unwrap();
        assert!(reserve(&mut db, now).unwrap().is_none());
        let article = json!({"query":{"pages":[{"ns":0,"title":"Novel topic","pageid":1234,"lastrevid":444,"extract":"A synthetic subject that has never been specified in any Damar domain."}]}});
        let notes = parse(job, &article);
        assert_eq!(notes.len(), 1);
        let tx = db.transaction().unwrap();
        store(&tx, job, &lease, &scope, now, &notes).unwrap();
        drop(tx);
        assert_eq!(summary(&db).unwrap()["count"], 0);
        let (new_job, new_lease, key) = reserve(&mut db, now + 60001).unwrap().unwrap();
        assert!(store(&db, job, &lease, &scope, now + 60002, &notes).is_err());
        store(&db, new_job, &new_lease, &key, now + 60002, &notes).unwrap();
        let s = summary(&db).unwrap();
        assert_eq!(s["count"], 1);
        assert_eq!(s["seed"], 1234);
        let t = now + 60003 + PERIOD;
        let (follow, token, prior) = reserve(&mut db, t).unwrap().unwrap();
        assert!(follow.url().contains("pageids=1234"));
        assert!(!follow.url().contains("Novel"));
        db.execute("UPDATE policy SET generation='changed'", [])
            .unwrap();
        assert!(store(&db, follow, &token, &prior, t, &notes).is_err());
        clear(&db).unwrap();
        assert_eq!(summary(&db).unwrap()["count"], 0);
        assert_eq!(
            db.query_row("SELECT count(*) FROM receipts", [], |r| r
                .get::<_, usize>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn failed_fetch_backs_off_and_does_not_fabricate_notes() {
        let mut db = memory();
        let now = now_ms();
        let (job, token, scope) = reserve(&mut db, now).unwrap().unwrap();
        store(&db, job, &token, &scope, now, &[]).unwrap();
        let s = summary(&db).unwrap();
        assert_eq!(s["count"], 0);
        assert_eq!(s["due"], now + 2 * PERIOD);
        assert_eq!(s["next"], "OpenAlex");
    }
    #[test]
    fn no_arbitrary_urls_or_retracted_articles() {
        let job = Job { step: 3, seed: 23 };
        assert!(job.url().contains("primary_topic.id:T23"));
        let mut work = json!({"id":"https://openalex.org/W41","primary_topic":{"id":"https://openalex.org/T23","display_name":"A new area"},"publication_year":2025,"is_retracted":false,"title":"Related study"});
        assert_eq!(parse(job, &json!({"results":[work]})).len(), 1);
        work["is_retracted"] = json!(true);
        assert!(parse(job, &json!({"results":[work]})).is_empty());
        work["is_retracted"] = json!(false);
        work["id"] = json!("https://example.org/W41");
        assert!(parse(job, &json!({"results":[work]})).is_empty());
    }
}
