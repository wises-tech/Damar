//! Skill runtime: skills are instruction text; capability comes from tools.
//! This module binds every skill to real Core tools by token classification,
//! detects external-service requirements from the full SKILL.md body, and
//! provides shared group executors (calc, data, text, convert, http) so the
//! largest skill groups execute deterministically inside Core instead of
//! depending on the model remembering to call a tool afterwards.

use std::collections::BTreeSet;

pub struct GroupDef {
    pub name: &'static str,
    pub keywords: &'static [&'static str],
    pub tools: &'static [&'static str],
}

// Ordered specific-first. A skill may match several groups; its tool set is
// the union, its primary group is the first match.
pub const GROUPS: &[GroupDef] = &[
    GroupDef { name: "security",
        keywords: &["security","cyber","pentest","vulnerability","vulnerabilities","forensic","malware","threat","siem","soc","appsec","infosec","hardening","audit"],
        tools: &["workspace_grep","workspace_read","workspace_shell","web_search","http_request","organ_open"] },
    GroupDef { name: "automation",
        keywords: &["automation","workflow","zapier","n8n","rube","integration","integrations","webhook","webhooks","bot","scheduler"],
        tools: &["http_request","workspace_shell","trusted_plugin_execute","mcp_discover","organ_open","web_search"] },
    GroupDef { name: "web-research",
        keywords: &["search","research","browser","scraping","crawl","crawler","seo","news","internet","web","website","landing"],
        tools: &["web_search","browser_fetch","browser_open","http_request","text_transform"] },
    GroupDef { name: "code",
        keywords: &["code","coding","python","javascript","typescript","rust","git","debug","debugging","docker","kubernetes","sql","database","devops","programming","software","frontend","backend","api","sdk","cli","compiler","refactor","testing","test","tests","deploy","deployment","infrastructure","cloud","aws","azure","gcp","agent","agents","llm","prompt","mcp","plugin","plugins"],
        tools: &["workspace_read","workspace_write","workspace_edit","workspace_grep","workspace_run","workspace_shell","workspace_list","http_request","document_read"] },
    GroupDef { name: "data",
        keywords: &["data","analytics","analysis","statistics","statistical","excel","spreadsheet","chart","charts","dashboard","dataset","datasets","etl","pipeline","visualization","metrics","kpi","csv","json","experiment","experiments","segmentation","forecast","forecasting"],
        tools: &["data_query","file_convert","document_read","calc_eval","workspace_read","workspace_shell"] },
    GroupDef { name: "media",
        keywords: &["image","images","video","audio","music","design","3d","animation","photo","photos","media","voice","game","games","gaming","graphic","graphics","illustration","ui","ux","figma","blender","render","rendering","subtitle","subtitles"],
        tools: &["media_verify","perceive_file","subtitle_verify","workspace_shell","organ_open","file_convert"] },
    GroupDef { name: "docs",
        keywords: &["document","documents","pdf","writing","email","presentation","presentations","report","reports","translate","translation","content","copywriting","blog","resume","proposal","slides","ppt","docs","letter","essay"],
        tools: &["document_read","text_transform","file_convert","workspace_read","workspace_write","web_search"] },
    GroupDef { name: "business",
        keywords: &["marketing","sales","finance","financial","business","ecommerce","shop","ads","advertising","crm","accounting","startup","entrepreneur","brand","branding","revenue","pricing","invoice","tax","investment","trading","crypto","estate","budget","profit"],
        tools: &["calc_eval","data_query","web_search","http_request","workspace_shell","organ_open"] },
    GroupDef { name: "productivity",
        keywords: &["calendar","task","tasks","project","meeting","meetings","note","notes","productivity","planner","planning","schedule","scheduling","todo","habit","okr","okrs","roadmap","goal","goals"],
        tools: &["plan_update","project_memory_add","organ_open","text_transform","calc_eval"] },
    GroupDef { name: "science",
        keywords: &["science","physics","chemistry","biology","math","mathematics","geology","astronomy","climate","medical","health","clinical","pharma","genomics","protein","metabolic","flux","weather","earthquake"],
        tools: &["calc_eval","data_query","web_search","mata_dewa_query","document_read"] },
    GroupDef { name: "legal-hr",
        keywords: &["legal","law","contract","contracts","compliance","hiring","recruiting","recruitment","employee","employees","policy","policies","hr"],
        tools: &["document_read","text_transform","web_search","workspace_read","workspace_write"] },
    GroupDef { name: "education",
        keywords: &["education","learning","teach","teaching","tutor","course","courses","student","students","exam","study","training","curriculum","quiz"],
        tools: &["text_transform","calc_eval","web_search","document_read","project_memory_add"] },
];

pub const GENERAL_TOOLS: &[&str] = &["workspace_shell","web_search","text_transform","calc_eval","document_read"];

// Shared Core executors bound to every skill, whatever its group: a skill
// must never be unable to compute, query data, transform text, convert a
// file, read a document, search the web, call a public API, or run a
// bounded shell step just because its name missed a keyword.
pub const CORE_TOOLS: &[&str] = &[
    "calc_eval", "data_query", "text_transform", "file_convert",
    "document_read", "web_search", "http_request", "workspace_shell",
];

/// Every real agent tool a SKILL.md may declare in its body. A skill that
/// names a tool in its instructions must be bound to that tool; token
/// classification of the English description alone left the Indonesian
/// damar-* operation skills bound to generic tools, so skill_execute
/// refused the very organ_open/damar_* calls the skill prescribes.
pub const KNOWN_TOOLS: &[&str] = &[
    "damar_find", "damar_receipt", "damar_inspect", "damar_control", "damar_ui",
    "perceive_file", "browser_open", "browser_act", "workspace_list",
    "workspace_read", "subtitle_verify", "media_verify", "workspace_grep",
    "workspace_write", "workspace_edit", "workspace_run", "workspace_shell",
    "browser_fetch", "computer_use_observe", "computer_use_act",
    "computer_use_ground", "skill_search", "web_search", "document_read",
    "skill_execute", "calc_eval", "data_query", "text_transform",
    "file_convert", "http_request", "skill_load", "mcp_discover",
    "trusted_plugin_execute", "organ_open", "organ_status", "mata_dewa_query",
    "plan_update", "project_memory_add", "pandawa_delegate",
    "session_token_usage",
];

/// Tools every Damar self-operation skill (damar-*, restart-core) needs to
/// operate Damar itself without the owner explaining the organ first.
pub const SELF_TOOLS: &[&str] = &[
    "organ_open", "organ_status", "damar_inspect", "damar_find",
    "damar_control", "damar_ui", "skill_search", "skill_load",
];

fn declared_tools(body: &str) -> Vec<&'static str> {
    let lower = body.to_ascii_lowercase();
    KNOWN_TOOLS.iter().copied().filter(|tool| {
        lower.match_indices(tool).any(|(i, _)| {
            let before = lower[..i].chars().next_back();
            let after = lower[i + tool.len()..].chars().next();
            let boundary = |c: Option<char>| {
                c.map_or(true, |c| !(c.is_ascii_alphanumeric() || c == '_'))
            };
            boundary(before) && boundary(after)
        })
    }).collect()
}

const SERVICE_SIGNALS: &[&str] = &[
    "api key", "api_key", "oauth", "access token", "bearer token",
    "client secret", "sign up for", "subscription required", "paid plan",
    "via rube", "credentials required", "login to your", "account required",
    "connect your account", "_api_key",
];

fn tokens(text: &str) -> BTreeSet<String> {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// Classify one skill. `body` is the SKILL.md text (bounded by caller);
/// service detection scans the body, not only the frontmatter description.
pub fn binding(id: &str, desc: &str, body: &str) -> serde_json::Value {
    let toks = tokens(&format!("{} {}", id, desc));
    let mut groups: Vec<&str> = Vec::new();
    let mut tools: BTreeSet<&str> = BTreeSet::new();
    for g in GROUPS {
        if g.keywords.iter().any(|k| toks.contains(*k)) {
            groups.push(g.name);
            tools.extend(g.tools.iter().copied());
        }
    }
    // Declared binding wins: tools named in the SKILL.md body are bound
    // verbatim, whatever the description classification guessed.
    let declared = declared_tools(body);
    tools.extend(declared.iter().copied());
    // Damar operating itself: damar-* operation skills and restart-core
    // always carry the organ/self tools. Simbion auto skills keep only
    // their declared binding; their logic is untouched here.
    let self_op = id == "restart-core"
        || (id.starts_with("damar-") && !id.starts_with("damar-simbion-"));
    if self_op {
        groups.insert(0, "damar-self");
        tools.extend(SELF_TOOLS.iter().copied());
    }
    if groups.is_empty() {
        groups.push("general");
        tools.extend(GENERAL_TOOLS.iter().copied());
    }
    tools.extend(CORE_TOOLS.iter().copied());
    let lower = body.to_ascii_lowercase();
    let signals: Vec<&str> = SERVICE_SIGNALS.iter()
        .filter(|s| lower.contains(**s)).copied().collect();
    let needs = !signals.is_empty();
    serde_json::json!({
        "group": groups[0],
        "groups": groups,
        "tools": tools.into_iter().collect::<Vec<_>>(),
        "status": if needs { "needs-service" } else { "live" },
        "serviceSignals": signals,
        "declaredTools": declared,
        "note": if needs {
            "Butuh layanan/kredensial eksternal; tool bersama siap, akun belum tentu terpasang"
        } else {
            "Hidup lewat tool bersama Core; skill adalah instruksi, eksekusi lewat tool terikat"
        },
    })
}

// ---------- calc_eval: safe arithmetic, no shell ----------
pub fn calc_eval(expr: &str) -> Result<serde_json::Value, String> {
    let chars: Vec<char> = expr.chars().collect();
    let mut pos = 0usize;
    fn peek(c: &[char], p: usize) -> Option<char> { c.get(p).copied() }
    fn skip(c: &[char], p: &mut usize) { while peek(c, *p) == Some(' ') { *p += 1; } }
    fn parse_expr(c: &[char], p: &mut usize) -> Result<f64, String> {
        let mut v = parse_term(c, p)?;
        loop {
            skip(c, p);
            match peek(c, *p) {
                Some('+') => { *p += 1; v += parse_term(c, p)?; }
                Some('-') => { *p += 1; v -= parse_term(c, p)?; }
                _ => return Ok(v),
            }
        }
    }
    fn parse_term(c: &[char], p: &mut usize) -> Result<f64, String> {
        let mut v = parse_factor(c, p)?;
        loop {
            skip(c, p);
            match peek(c, *p) {
                Some('*') => { *p += 1; v *= parse_factor(c, p)?; }
                Some('/') => { *p += 1; let d = parse_factor(c, p)?;
                    if d == 0.0 { return Err("DIVIDE_BY_ZERO".into()); } v /= d; }
                Some('%') => {
                    // Postfix percent (17%*2400) vs modulo (17%5): percent
                    // when what follows cannot start a factor operand chain
                    // other than an operator or the end.
                    let mut q = *p + 1;
                    skip(c, &mut q);
                    match peek(c, q) {
                        None | Some('+') | Some('-') | Some('*') | Some('/')
                        | Some(')') | Some('%') => { *p += 1; v /= 100.0; }
                        _ => { *p += 1; let d = parse_factor(c, p)?;
                            if d == 0.0 { return Err("DIVIDE_BY_ZERO".into()); } v %= d; }
                    }
                }
                _ => return Ok(v),
            }
        }
    }
    fn parse_factor(c: &[char], p: &mut usize) -> Result<f64, String> {
        let base = parse_atom(c, p)?;
        skip(c, p);
        if peek(c, *p) == Some('^') {
            *p += 1;
            let exp = parse_factor(c, p)?;
            return Ok(base.powf(exp));
        }
        Ok(base)
    }
    fn parse_atom(c: &[char], p: &mut usize) -> Result<f64, String> {
        skip(c, p);
        match peek(c, *p) {
            Some('-') => { *p += 1; Ok(-parse_atom(c, p)?) }
            Some('+') => { *p += 1; parse_atom(c, p) }
            Some('(') => {
                *p += 1;
                let v = parse_expr(c, p)?;
                skip(c, p);
                if peek(c, *p) != Some(')') { return Err("CALC_EXPECTED_RPAREN".into()); }
                *p += 1;
                Ok(v)
            }
            Some(ch) if ch.is_ascii_digit() || ch == '.' => {
                let start = *p;
                while matches!(peek(c, *p), Some(d) if d.is_ascii_digit() || d == '.') { *p += 1; }
                let s: String = c[start..*p].iter().collect();
                s.parse::<f64>().map_err(|_| "CALC_BAD_NUMBER".to_string())
            }
            Some(ch) if ch.is_ascii_alphabetic() => {
                let start = *p;
                while matches!(peek(c, *p), Some(d) if d.is_ascii_alphanumeric()) { *p += 1; }
                let name: String = c[start..*p].iter().collect::<String>().to_ascii_lowercase();
                match name.as_str() {
                    "pi" => Ok(std::f64::consts::PI),
                    "e" => Ok(std::f64::consts::E),
                    "sqrt" | "abs" | "ln" | "log10" | "sin" | "cos" | "tan" | "floor" | "ceil" | "round" => {
                        skip(c, p);
                        if peek(c, *p) != Some('(') { return Err("CALC_EXPECTED_LPAREN".into()); }
                        *p += 1;
                        let v = parse_expr(c, p)?;
                        skip(c, p);
                        if peek(c, *p) != Some(')') { return Err("CALC_EXPECTED_RPAREN".into()); }
                        *p += 1;
                        Ok(match name.as_str() {
                            "sqrt" => v.sqrt(), "abs" => v.abs(), "ln" => v.ln(),
                            "log10" => v.log10(), "sin" => v.sin(), "cos" => v.cos(),
                            "tan" => v.tan(), "floor" => v.floor(), "ceil" => v.ceil(),
                            _ => v.round(),
                        })
                    }
                    _ => Err(format!("CALC_UNKNOWN_NAME:{name}")),
                }
            }
            _ => Err("CALC_SYNTAX".into()),
        }
    }
    if expr.trim().is_empty() { return Err("CALC_EMPTY".into()); }
    if expr.len() > 500 { return Err("CALC_TOO_LONG".into()); }
    let value = parse_expr(&chars, &mut pos)?;
    skip(&chars, &mut pos);
    if pos != chars.len() { return Err("CALC_TRAILING_INPUT".into()); }
    if !value.is_finite() { return Err("CALC_NON_FINITE".into()); }
    let value = (value * 1e10).round() / 1e10;
    Ok(serde_json::json!({"expression": expr, "value": value}))
}

// ---------- data_query: CSV/JSON rows, stats, group-by ----------
fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_q = false;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' if in_q && chars.peek() == Some(&'"') => { field.push('"'); chars.next(); }
            '"' => in_q = !in_q,
            ',' if !in_q => { row.push(std::mem::take(&mut field)); }
            '\n' if !in_q => { row.push(std::mem::take(&mut field)); rows.push(std::mem::take(&mut row)); }
            '\r' => {}
            _ => field.push(ch),
        }
    }
    if !field.is_empty() || !row.is_empty() { row.push(field); rows.push(row); }
    rows.into_iter().filter(|r| r.iter().any(|c| !c.trim().is_empty())).collect()
}

pub fn data_query(args: &serde_json::Value, read_file: &dyn Fn(&str) -> Result<String, String>)
    -> Result<serde_json::Value, String>
{
    let text = match args["text"].as_str() {
        Some(t) if !t.is_empty() => t.to_string(),
        _ => {
            let path = args["path"].as_str().unwrap_or("");
            if path.is_empty() { return Err("DATA_TEXT_OR_PATH_REQUIRED".into()); }
            read_file(path)?
        }
    };
    if text.len() > 2_000_000 { return Err("DATA_TOO_LARGE".into()); }
    // Normalize to header + rows of strings.
    let (header, rows): (Vec<String>, Vec<Vec<String>>) =
        if text.trim_start().starts_with('[') || text.trim_start().starts_with('{') {
            let v: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "DATA_BAD_JSON".to_string())?;
            let arr = match &v {
                serde_json::Value::Array(a) => a.clone(),
                serde_json::Value::Object(_) => vec![v.clone()],
                _ => return Err("DATA_JSON_NOT_ROWS".into()),
            };
            let mut header: Vec<String> = Vec::new();
            for item in &arr {
                if let Some(o) = item.as_object() {
                    for k in o.keys() { if !header.contains(k) { header.push(k.clone()); } }
                }
            }
            if header.is_empty() { return Err("DATA_JSON_NO_FIELDS".into()); }
            let rows = arr.iter().map(|item| header.iter().map(|h| {
                match &item[h] {
                    serde_json::Value::Null => String::new(),
                    serde_json::Value::String(s) => s.clone(),
                    other => other.to_string(),
                }
            }).collect()).collect();
            (header, rows)
        } else {
            let mut all = parse_csv(&text);
            if all.len() < 2 { return Err("DATA_CSV_NEEDS_HEADER_AND_ROW".into()); }
            let header = all.remove(0);
            (header, all)
        };
    let col = |name: &str| header.iter().position(|h| h.eq_ignore_ascii_case(name));
    let op = args["op"].as_str().unwrap_or("describe").to_ascii_lowercase();
    let column = args["column"].as_str().unwrap_or("");
    let numeric = |idx: usize| -> Vec<f64> {
        rows.iter().filter_map(|r| r.get(idx)
            .and_then(|c| c.trim().replace(',', "").parse::<f64>().ok())).collect()
    };
    let stats = |vals: &[f64]| -> serde_json::Value {
        if vals.is_empty() { return serde_json::json!({"count": 0}); }
        let sum: f64 = vals.iter().sum();
        let mean = sum / vals.len() as f64;
        let mut sorted = vals.to_vec();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let median = sorted[sorted.len() / 2];
        let var = vals.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / vals.len() as f64;
        serde_json::json!({"count": vals.len(), "sum": sum, "mean": mean,
            "median": median, "min": sorted[0], "max": sorted[sorted.len()-1],
            "stdev": var.sqrt()})
    };
    match op.as_str() {
        "describe" => {
            let mut cols = serde_json::Map::new();
            for (i, h) in header.iter().enumerate() {
                let vals = numeric(i);
                if vals.len() * 2 >= rows.len() && !vals.is_empty() {
                    cols.insert(h.clone(), stats(&vals));
                } else {
                    let distinct: BTreeSet<&str> = rows.iter()
                        .filter_map(|r| r.get(i).map(|s| s.as_str())).collect();
                    cols.insert(h.clone(), serde_json::json!({
                        "distinct": distinct.len(),
                        "sample": distinct.iter().take(5).collect::<Vec<_>>()}));
                }
            }
            Ok(serde_json::json!({"rows": rows.len(), "columns": header, "describe": cols}))
        }
        "stats" | "sum" | "mean" | "count" => {
            let idx = col(column).ok_or_else(|| format!("DATA_COLUMN_NOT_FOUND:{column}"))?;
            Ok(serde_json::json!({"rows": rows.len(), "column": header[idx],
                "stats": stats(&numeric(idx))}))
        }
        "groupby" => {
            let gidx = col(column).ok_or_else(|| format!("DATA_COLUMN_NOT_FOUND:{column}"))?;
            let vidx = args["valueColumn"].as_str().and_then(col);
            let mut groups: std::collections::BTreeMap<String, Vec<f64>> = Default::default();
            let mut counts: std::collections::BTreeMap<String, usize> = Default::default();
            for r in &rows {
                let key = r.get(gidx).cloned().unwrap_or_default();
                *counts.entry(key.clone()).or_default() += 1;
                if let Some(vi) = vidx {
                    if let Some(v) = r.get(vi).and_then(|c| c.trim().replace(',', "").parse::<f64>().ok()) {
                        groups.entry(key).or_default().push(v);
                    }
                }
            }
            let out: Vec<serde_json::Value> = counts.iter().map(|(k, c)| {
                let mut o = serde_json::json!({"group": k, "rows": c});
                if let Some(vals) = groups.get(k) { o["stats"] = stats(vals); }
                o
            }).collect();
            Ok(serde_json::json!({"rows": rows.len(), "groupBy": header[gidx], "groups": out}))
        }
        "filter" => {
            let idx = col(column).ok_or_else(|| format!("DATA_COLUMN_NOT_FOUND:{column}"))?;
            let want = args["equals"].as_str().unwrap_or("");
            let matched: Vec<serde_json::Value> = rows.iter()
                .filter(|r| r.get(idx).map(|c| c.eq_ignore_ascii_case(want)).unwrap_or(false))
                .take(100)
                .map(|r| {
                    let mut o = serde_json::Map::new();
                    for (i, h) in header.iter().enumerate() {
                        o.insert(h.clone(), serde_json::json!(r.get(i).cloned().unwrap_or_default()));
                    }
                    serde_json::Value::Object(o)
                }).collect();
            Ok(serde_json::json!({"rows": rows.len(), "matched": matched.len(), "data": matched}))
        }
        _ => Err(format!("DATA_OP_UNKNOWN:{op}")),
    }
}

// ---------- text_transform ----------
pub fn text_transform(args: &serde_json::Value) -> Result<serde_json::Value, String> {
    let text = args["text"].as_str().unwrap_or("");
    if text.is_empty() { return Err("TEXT_REQUIRED".into()); }
    if text.len() > 500_000 { return Err("TEXT_TOO_LARGE".into()); }
    let op = args["op"].as_str().unwrap_or("stats").to_ascii_lowercase();
    let words: Vec<&str> = text.split_whitespace().collect();
    match op.as_str() {
        "stats" => {
            let sentences = text.split(['.', '!', '?'])
                .filter(|s| !s.trim().is_empty()).count();
            let mut freq: std::collections::HashMap<String, usize> = Default::default();
            for w in &words {
                let clean: String = w.to_ascii_lowercase().chars()
                    .filter(|c| c.is_ascii_alphanumeric()).collect();
                if clean.len() > 3 { *freq.entry(clean).or_default() += 1; }
            }
            let mut top: Vec<(String, usize)> = freq.into_iter().collect();
            top.sort_by(|a, b| b.1.cmp(&a.1));
            Ok(serde_json::json!({"chars": text.chars().count(), "words": words.len(),
                "sentences": sentences, "lines": text.lines().count(),
                "readingMinutes": (words.len() as f64 / 200.0 * 10.0).round() / 10.0,
                "topWords": top.iter().take(10)
                    .map(|(w, c)| serde_json::json!({"word": w, "count": c}))
                    .collect::<Vec<_>>()}))
        }
        "extract" => {
            let mut urls = Vec::new();
            let mut emails = Vec::new();
            for w in &words {
                let w = w.trim_matches(|c: char| ",.;()[]{}\"'".contains(c));
                if w.starts_with("http://") || w.starts_with("https://") { urls.push(w.to_string()); }
                if w.contains('@') && w.rsplit('@').next().map(|d| d.contains('.')).unwrap_or(false) {
                    emails.push(w.to_string());
                }
            }
            urls.sort(); urls.dedup();
            emails.sort(); emails.dedup();
            Ok(serde_json::json!({"urls": urls, "emails": emails}))
        }
        "slug" => {
            let slug: String = text.to_ascii_lowercase().chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                .collect::<String>()
                .split('-').filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
            Ok(serde_json::json!({"slug": slug}))
        }
        "summarize" => {
            // Extractive: score sentences by content-word frequency.
            let sentences: Vec<&str> = text.split(['.', '!', '?'])
                .map(str::trim).filter(|s| s.split_whitespace().count() >= 4).collect();
            if sentences.is_empty() { return Err("TEXT_NO_SENTENCES".into()); }
            let mut freq: std::collections::HashMap<String, usize> = Default::default();
            for w in &words {
                let clean: String = w.to_ascii_lowercase().chars()
                    .filter(|c| c.is_ascii_alphanumeric()).collect();
                if clean.len() > 3 { *freq.entry(clean).or_default() += 1; }
            }
            let want = args["sentences"].as_u64().unwrap_or(3).clamp(1, 10) as usize;
            let mut scored: Vec<(usize, f64, &str)> = sentences.iter().enumerate().map(|(i, s)| {
                let score: usize = s.split_whitespace().map(|w| {
                    let clean: String = w.to_ascii_lowercase().chars()
                        .filter(|c| c.is_ascii_alphanumeric()).collect();
                    freq.get(&clean).copied().unwrap_or(0)
                }).sum();
                (i, score as f64 / s.split_whitespace().count().max(1) as f64, *s)
            }).collect();
            scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            let mut picked: Vec<(usize, &str)> = scored.iter().take(want)
                .map(|(i, _, s)| (*i, *s)).collect();
            picked.sort_by_key(|(i, _)| *i);
            Ok(serde_json::json!({"summary": picked.iter().map(|(_, s)| *s)
                .collect::<Vec<_>>().join(". ") + ".",
                "sourceSentences": sentences.len()}))
        }
        "case" => {
            let mode = args["mode"].as_str().unwrap_or("title");
            let out = match mode {
                "upper" => text.to_uppercase(),
                "lower" => text.to_lowercase(),
                "title" => text.split_whitespace().map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        Some(f) => f.to_uppercase().collect::<String>()
                            + &c.as_str().to_lowercase(),
                        None => String::new(),
                    }
                }).collect::<Vec<_>>().join(" "),
                _ => return Err(format!("TEXT_CASE_UNKNOWN:{mode}")),
            };
            Ok(serde_json::json!({"text": out}))
        }
        _ => Err(format!("TEXT_OP_UNKNOWN:{op}")),
    }
}

// ---------- file_convert: csv/json/md text conversions ----------
pub fn file_convert(args: &serde_json::Value, read_file: &dyn Fn(&str) -> Result<String, String>)
    -> Result<serde_json::Value, String>
{
    let text = match args["text"].as_str() {
        Some(t) if !t.is_empty() => t.to_string(),
        _ => {
            let path = args["path"].as_str().unwrap_or("");
            if path.is_empty() { return Err("CONVERT_TEXT_OR_PATH_REQUIRED".into()); }
            read_file(path)?
        }
    };
    if text.len() > 2_000_000 { return Err("CONVERT_TOO_LARGE".into()); }
    let to = args["to"].as_str().unwrap_or("json").to_ascii_lowercase();
    match to.as_str() {
        "json" => {
            if text.trim_start().starts_with('[') || text.trim_start().starts_with('{') {
                let v: serde_json::Value = serde_json::from_str(&text)
                    .map_err(|_| "CONVERT_BAD_JSON".to_string())?;
                return Ok(serde_json::json!({"format": "json",
                    "text": serde_json::to_string_pretty(&v).unwrap_or_default()}));
            }
            let mut all = parse_csv(&text);
            if all.is_empty() { return Err("CONVERT_EMPTY".into()); }
            let header = all.remove(0);
            let rows: Vec<serde_json::Value> = all.iter().map(|r| {
                let mut o = serde_json::Map::new();
                for (i, h) in header.iter().enumerate() {
                    let cell = r.get(i).cloned().unwrap_or_default();
                    let val = cell.trim().parse::<f64>()
                        .map(|n| serde_json::json!(n))
                        .unwrap_or_else(|_| serde_json::json!(cell));
                    o.insert(h.clone(), val);
                }
                serde_json::Value::Object(o)
            }).collect();
            Ok(serde_json::json!({"format": "json", "rows": rows.len(),
                "text": serde_json::to_string_pretty(&rows).unwrap_or_default()}))
        }
        "csv" => {
            let v: serde_json::Value = serde_json::from_str(&text)
                .map_err(|_| "CONVERT_BAD_JSON".to_string())?;
            let arr = v.as_array().ok_or("CONVERT_JSON_NOT_ARRAY")?;
            let mut header: Vec<String> = Vec::new();
            for item in arr {
                if let Some(o) = item.as_object() {
                    for k in o.keys() { if !header.contains(k) { header.push(k.clone()); } }
                }
            }
            if header.is_empty() { return Err("CONVERT_NO_FIELDS".into()); }
            let esc = |s: &str| if s.contains([',', '"', '\n']) {
                format!("\"{}\"", s.replace('"', "\"\""))
            } else { s.to_string() };
            let mut out = header.join(",") + "\n";
            for item in arr {
                let cells: Vec<String> = header.iter().map(|h| esc(match &item[h] {
                    serde_json::Value::Null => "",
                    serde_json::Value::String(s) => s.as_str(),
                    other => return esc(&other.to_string()),
                })).collect();
                out.push_str(&cells.join(","));
                out.push('\n');
            }
            Ok(serde_json::json!({"format": "csv", "rows": arr.len(), "text": out}))
        }
        "text" => {
            // Markdown/HTML to plain text, bounded and honest.
            let mut out = String::new();
            let mut in_tag = false;
            for ch in text.chars() {
                match ch {
                    '<' => in_tag = true,
                    '>' => in_tag = false,
                    _ if !in_tag => out.push(ch),
                    _ => {}
                }
            }
            let plain: Vec<String> = out.lines().map(|l| {
                l.trim().trim_start_matches('#').trim()
                    .replace("**", "").replace("__", "").replace('`', "")
            }).filter(|l| !l.is_empty()).collect();
            Ok(serde_json::json!({"format": "text", "text": plain.join("\n")}))
        }
        _ => Err(format!("CONVERT_TO_UNKNOWN:{to}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binding_groups_and_service_detection() {
        let b = binding("ab-test-analysis", "Analyze A/B test results", "no keys here");
        assert_eq!(b["status"], "live");
        assert!(b["tools"].as_array().unwrap().iter().any(|t| t == "data_query")
            || b["tools"].as_array().unwrap().iter().any(|t| t == "workspace_shell"));
        let n = binding("activecampaign-automation", "Automation via Rube MCP",
            "Requires an API key and OAuth. Automation via Rube MCP.");
        assert_eq!(n["status"], "needs-service");
        assert_eq!(n["group"], "automation");
        let g = binding("00-andruia-consultant", "Consultant advisor", "plain advice");
        assert_eq!(g["status"], "live");
        assert!(!g["tools"].as_array().unwrap().is_empty());
    }

    #[test]
    fn binding_honours_declared_and_self_tools() {
        // Regression: damar-kartu-money prescribes organ_open money,
        // damar_inspect finance, damar_control collection.list, but the
        // old English token classification bound only generic data tools,
        // so skill_execute refused its own prescribed calls.
        let body = "- `organ_open` membuka kartu.\n- `organ_status` keadaan.\n\
                    - `damar_inspect` module `finance`.\n\
                    - `damar_control` collection.list `finance`.\n\
                    - `damar_find` mencari rute.";
        let b = binding("damar-kartu-money",
            "Operasikan Kartu Uang di Presence Damar: ringkasan keuangan", body);
        assert_eq!(b["group"], "damar-self");
        let tools: Vec<&str> = b["tools"].as_array().unwrap()
            .iter().filter_map(|t| t.as_str()).collect();
        for tool in ["organ_open", "organ_status", "damar_inspect",
                     "damar_control", "damar_find", "damar_ui"] {
            assert!(tools.contains(&tool), "missing {tool}: {tools:?}");
        }
        assert!(b["declaredTools"].as_array().unwrap()
            .iter().any(|t| t == "organ_open"));
        // A non-self skill gains exactly the tools it declares, no more
        // organ access than it asked for.
        let n = binding("plain-notes", "Take notes",
            "Use `organ_open` only. organ_openx is not a tool.");
        let tools: Vec<&str> = n["tools"].as_array().unwrap()
            .iter().filter_map(|t| t.as_str()).collect();
        assert!(tools.contains(&"organ_open"));
        assert!(!tools.contains(&"damar_control"));
        // restart-core keeps workspace_shell for its detached helper.
        let r = binding("restart-core", "Mulai ulang Core Damar",
            "Jalankan helper lewat `workspace_shell`.");
        assert_eq!(r["group"], "damar-self");
        assert!(r["tools"].as_array().unwrap()
            .iter().any(|t| t == "workspace_shell"));
    }

    #[test]
    fn calc_works() {
        assert_eq!(calc_eval("17%*2400").unwrap()["value"], 408.0);
        assert_eq!(calc_eval("17%5").unwrap()["value"], 2.0);
        assert_eq!(calc_eval("0.17*2400").unwrap()["value"], 408.0);
        assert_eq!(calc_eval("(2+3)^2").unwrap()["value"], 25.0);
        assert_eq!(calc_eval("sqrt(144)+abs(-1)").unwrap()["value"], 13.0);
        assert!(calc_eval("1/0").is_err());
        assert!(calc_eval("rm -rf").is_err());
    }

    #[test]
    fn data_query_works() {
        let csv = "kota,nilai\nBogor,10\nJakarta,20\nBogor,30\n";
        let read = |_: &str| Err("NOPE".to_string());
        let d = data_query(&serde_json::json!({"text": csv, "op": "describe"}), &read).unwrap();
        assert_eq!(d["rows"], 3);
        assert_eq!(d["describe"]["nilai"]["mean"], 20.0);
        let g = data_query(&serde_json::json!({"text": csv, "op": "groupby",
            "column": "kota", "valueColumn": "nilai"}), &read).unwrap();
        let bogor = g["groups"].as_array().unwrap().iter()
            .find(|x| x["group"] == "Bogor").unwrap();
        assert_eq!(bogor["stats"]["sum"], 40.0);
    }

    #[test]
    fn text_and_convert_work() {
        let s = text_transform(&serde_json::json!({"text":
            "Damar adalah entitas digital. Damar mengontrol PC owner. \
             Entitas digital itu hidup di Core. Kucing tidur di dapur.",
            "op": "summarize", "sentences": 2})).unwrap();
        assert!(s["summary"].as_str().unwrap().contains("Damar"));
        let e = text_transform(&serde_json::json!({"text":
            "lihat https://example.com/a dan mail ke a@b.co.id", "op": "extract"})).unwrap();
        assert_eq!(e["urls"][0], "https://example.com/a");
        assert_eq!(e["emails"][0], "a@b.co.id");
        let read = |_: &str| Err("NOPE".to_string());
        let j = file_convert(&serde_json::json!({"text": "a,b\n1,2\n3,4\n", "to": "json"}), &read).unwrap();
        assert_eq!(j["rows"], 2);
        let c = file_convert(&serde_json::json!({"text": "[{\"a\":1}]", "to": "csv"}), &read).unwrap();
        assert!(c["text"].as_str().unwrap().contains("a\n1"));
    }
}
