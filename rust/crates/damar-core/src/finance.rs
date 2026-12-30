//! Finance organ: FinancialFlow tables owned by Core.
//!
//! Tables: transactions, accounts, categories, budgets, assets, goals,
//! bills, settings. One JSON store in the data dir, atomic writes, backup
//! before every import. Apps Script sync is pull-first (Core fetches the
//! owner's web app with a bearer token) because Core is loopback only;
//! a token-authenticated push endpoint exists for owners who expose Core
//! through their own tunnel. The token itself is never stored, only its
//! SHA-256 hash.
//!
//! Public builds ship with an empty Finance: the store is created empty in
//! the owner's local data root and no seed rows exist in code. Analysis,
//! advice, and questions run through Damar Core's active provider and
//! model; Finance has no direct Gemini or OpenRouter dependency and no
//! separate key. Run scripts/scan-finance-public.py before any push.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const TABLES: [&str; 7] = [
    "transactions", "accounts", "categories", "budgets", "assets", "goals", "bills",
];

fn lock() -> &'static Mutex<()> {
    static L: OnceLock<Mutex<()>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(()))
}

fn store_path() -> PathBuf { crate::data_dir().join("finance.json") }
fn sync_path() -> PathBuf { crate::data_dir().join("finance-sync.json") }
fn watchlist_path() -> PathBuf { crate::data_dir().join("finance-watchlist.json") }
fn portfolio_path() -> PathBuf { crate::data_dir().join("finance-portfolio.json") }

const WATCHLIST_MAX: usize = 24;
const QUOTE_CACHE_TTL_MS: i64 = 60_000;
const STOCK_STALE_AFTER_MS: i64 = 900_000;
const CRYPTO_STALE_AFTER_MS: i64 = 300_000;
const PORTFOLIO_QUOTE_TTL_MS: i64 = 60_000;
const FX_STALE_AFTER_MS: i64 = 72 * 3_600_000;
const PORTFOLIO_MAX: usize = 300;
const TROY_OUNCE_GRAMS: f64 = 31.1034768;

fn empty_store() -> Value {
    json!({"version": 1, "transactions": [], "accounts": [], "categories": [],
           "budgets": [], "assets": [], "goals": [], "bills": [], "settings": {}})
}

pub fn load_store() -> Value {
    let mut v: Value = fs::read(store_path())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(empty_store);
    if !v.is_object() { v = empty_store(); }
    for t in TABLES {
        if !v[t].is_array() { v[t] = json!([]); }
    }
    if !v["settings"].is_object() { v["settings"] = json!({}); }
    v
}

fn save_store(v: &Value) -> Result<(), String> {
    let dir = crate::data_dir();
    fs::create_dir_all(&dir).map_err(|_| "DATA_DIR_FAILED".to_string())?;
    let tmp = dir.join("finance.json.tmp");
    let body = serde_json::to_vec_pretty(v).map_err(|_| "ENCODE_FAILED".to_string())?;
    fs::write(&tmp, body).map_err(|_| "WRITE_FAILED".to_string())?;
    fs::rename(&tmp, store_path()).map_err(|_| "RENAME_FAILED".to_string())
}

#[derive(Clone)]
struct RawQuote {
    price: f64,
    change_pct: Option<f64>,
    currency: String,
    source_name: String,
    source_time_ms: i64,
    market_closed: bool,
    market_state: String,
}

#[derive(Clone)]
struct QuoteCacheEntry {
    provider_symbol: String,
    fetched_at_ms: i64,
    raw: RawQuote,
}

fn quote_cache() -> &'static Mutex<HashMap<String, QuoteCacheEntry>> {
    static C: OnceLock<Mutex<HashMap<String, QuoteCacheEntry>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

fn clean_watch_name(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control() && *c != '<' && *c != '>')
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect()
}

fn normalize_watch_input(payload: &Value) -> Result<(String, String, String, String), String> {
    let kind = match text(&payload["kind"]).to_ascii_lowercase().as_str() {
        "stock" | "saham" => "stock",
        "crypto" | "kripto" | "coin" => "crypto",
        _ => return Err("WATCHLIST_KIND_INVALID".into()),
    };
    let raw = text(&payload["symbol"]);
    let (symbol, provider_symbol) = if kind == "stock" {
        let s = raw.to_ascii_uppercase();
        let valid = !s.is_empty()
            && s.len() <= 16
            && s.chars().any(|c| c.is_ascii_alphanumeric())
            && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '^'));
        if !valid { return Err("WATCHLIST_SYMBOL_INVALID".into()); }
        (s.clone(), s)
    } else {
        let s = raw.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_uppercase();
        if s.len() < 2 || s.len() > 20 { return Err("WATCHLIST_SYMBOL_INVALID".into()); }
        let provider = if s.ends_with("USDT") || s.ends_with("USDC") || s.ends_with("BUSD") || s.ends_with("USD") {
            s.clone()
        } else {
            format!("{s}USDT")
        };
        (s, provider)
    };
    let name = clean_watch_name(&text(&payload["name"]));
    Ok((kind.to_string(), symbol, provider_symbol, name))
}

fn watchlist_load() -> Vec<Value> {
    fs::read(watchlist_path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v["items"].as_array().cloned())
        .unwrap_or_default()
}

fn watchlist_save(items: &[Value]) -> Result<(), String> {
    let dir = crate::data_dir();
    fs::create_dir_all(&dir).map_err(|_| "DATA_DIR_FAILED".to_string())?;
    let tmp = dir.join("finance-watchlist.json.tmp");
    let body = serde_json::to_vec_pretty(&json!({"version": 1, "items": items}))
        .map_err(|_| "ENCODE_FAILED".to_string())?;
    fs::write(&tmp, body).map_err(|_| "WRITE_FAILED".to_string())?;
    fs::rename(&tmp, watchlist_path()).map_err(|_| "RENAME_FAILED".to_string())
}

pub fn watchlist_list() -> Value {
    json!({"items": watchlist_load()})
}

pub fn watchlist_upsert(payload: &Value) -> Result<Value, String> {
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut items = watchlist_load();
    let id = text(&payload["id"]);
    let pos = if id.is_empty() {
        None
    } else {
        Some(items.iter().position(|x| text(&x["id"]) == id).ok_or_else(|| "WATCHLIST_NOT_FOUND".to_string())?)
    };
    let mut input = payload.clone();
    if let Some(p) = pos {
        if input.get("kind").map(|v| v.is_null()).unwrap_or(true) { input["kind"] = items[p]["kind"].clone(); }
        if input.get("symbol").map(|v| text(v).is_empty()).unwrap_or(true) { input["symbol"] = items[p]["symbol"].clone(); }
        if input.get("name").is_none() { input["name"] = items[p]["name"].clone(); }
    }
    let (kind, symbol, provider_symbol, name) = normalize_watch_input(&input)?;
    if items.iter().enumerate().any(|(i, x)| Some(i) != pos
        && text(&x["kind"]) == kind
        && text(&x["providerSymbol"]).eq_ignore_ascii_case(&provider_symbol))
    {
        return Err("WATCHLIST_DUPLICATE".into());
    }
    let now = crate::now_ms();
    let item = if let Some(p) = pos {
        let created = items[p]["createdAtMs"].clone();
        let item = json!({
            "id": id, "kind": kind, "symbol": symbol, "providerSymbol": provider_symbol,
            "name": name, "createdAtMs": created, "updatedAtMs": now,
        });
        items[p] = item.clone();
        item
    } else {
        if items.len() >= WATCHLIST_MAX { return Err("WATCHLIST_FULL".into()); }
        let seed = format!("{now}-{kind}-{provider_symbol}-{}", items.len());
        let new_id = format!("wl_{}", &sha256_hex(seed.as_bytes())[..12]);
        let item = json!({
            "id": new_id, "kind": kind, "symbol": symbol, "providerSymbol": provider_symbol,
            "name": name, "createdAtMs": now, "updatedAtMs": now,
        });
        items.push(item.clone());
        item
    };
    watchlist_save(&items)?;
    Ok(json!({"item": item, "items": items}))
}

pub fn watchlist_delete(id: &str) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() { return Err("ID_REQUIRED".into()); }
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut items = watchlist_load();
    let before = items.len();
    items.retain(|x| text(&x["id"]) != id);
    if items.len() == before { return Err("WATCHLIST_NOT_FOUND".into()); }
    watchlist_save(&items)?;
    Ok(json!({"deleted": id, "items": items}))
}

fn portfolio_builtin_types() -> Vec<(&'static str, &'static str, &'static str, &'static str)> {
    vec![
        ("stock", "Saham", "Pasar", "market_stock"),
        ("crypto", "Crypto", "Pasar", "market_crypto"),
        ("mutual_fund", "Reksa Dana", "Pasar", "manual"),
        ("bond", "Obligasi", "Pendapatan Tetap", "fixed"),
        ("sbn", "SBN (ORI/SR/ST/SBR)", "Pendapatan Tetap", "fixed"),
        ("deposit", "Deposito", "Pendapatan Tetap", "fixed"),
        ("gold_physical", "Emas Fisik", "Logam Mulia", "gold"),
        ("gold_digital", "Emas Digital", "Logam Mulia", "gold"),
        ("property", "Properti", "Aset Nyata", "manual"),
        ("vehicle", "Kendaraan", "Aset Nyata", "manual"),
        ("other", "Aset Lain", "Lainnya", "manual"),
    ]
}

fn clean_portfolio_text(raw: &str, max: usize) -> String {
    raw.chars()
        .filter(|c| !c.is_control() && *c != '<' && *c != '>')
        .collect::<String>()
        .trim()
        .chars()
        .take(max)
        .collect()
}

fn empty_portfolio_store() -> Value {
    json!({"version": 1, "customTypes": [], "items": []})
}

fn portfolio_load_store() -> Value {
    let mut v: Value = fs::read(portfolio_path())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(empty_portfolio_store);
    if !v.is_object() { v = empty_portfolio_store(); }
    if !v["customTypes"].is_array() { v["customTypes"] = json!([]); }
    if !v["items"].is_array() { v["items"] = json!([]); }
    v
}

fn portfolio_save_store(v: &Value) -> Result<(), String> {
    let dir = crate::data_dir();
    fs::create_dir_all(&dir).map_err(|_| "DATA_DIR_FAILED".to_string())?;
    let tmp = dir.join("finance-portfolio.json.tmp");
    let body = serde_json::to_vec_pretty(v).map_err(|_| "ENCODE_FAILED".to_string())?;
    fs::write(&tmp, body).map_err(|_| "WRITE_FAILED".to_string())?;
    fs::rename(&tmp, portfolio_path()).map_err(|_| "RENAME_FAILED".to_string())
}

fn portfolio_types_json(store: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = portfolio_builtin_types().iter().map(|(id, label, group, behavior)| {
        json!({"id": id, "label": label, "group": group, "behavior": behavior,
               "builtin": true, "custom": false})
    }).collect();
    if let Some(custom) = store["customTypes"].as_array() {
        for t in custom {
            let id = text(&t["id"]);
            if id.is_empty() { continue; }
            out.push(json!({"id": id, "label": t["label"], "group": "Kustom",
                            "behavior": "manual", "builtin": false, "custom": true,
                            "createdAtMs": t["createdAtMs"]}));
        }
    }
    out
}

fn portfolio_type_info(store: &Value, type_id: &str) -> Option<(String, String)> {
    let wanted = type_id.trim().to_ascii_lowercase();
    for (id, label, _group, behavior) in portfolio_builtin_types() {
        if id == wanted { return Some((label.to_string(), behavior.to_string())); }
    }
    if let Some(custom) = store["customTypes"].as_array() {
        for t in custom {
            if text(&t["id"]).eq_ignore_ascii_case(&wanted) {
                return Some((text(&t["label"]), "manual".to_string()));
            }
        }
    }
    None
}

fn portfolio_optional_number(v: &Value, field: &str) -> Result<Option<f64>, String> {
    if v.is_null() { return Ok(None); }
    if let Some(s) = v.as_str() {
        if s.trim().is_empty() { return Ok(None); }
    }
    match parse_f64(v) {
        Some(n) if n.is_finite() && n >= 0.0 => Ok(Some(n)),
        _ => Err(format!("PORTFOLIO_{field}_INVALID")),
    }
}

fn portfolio_valid_date(s: &str) -> bool {
    let d = s.trim();
    if d.len() != 10 { return false; }
    let b = d.as_bytes();
    if b[4] != b'-' || b[7] != b'-' { return false; }
    let y = d[0..4].parse::<i32>().ok();
    let m = d[5..7].parse::<u32>().ok();
    let day = d[8..10].parse::<u32>().ok();
    match (y, m, day) {
        (Some(y), Some(m), Some(day)) => {
            if !(1900..=2200).contains(&y) || !(1..=12).contains(&m) || day == 0 { return false; }
            let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
            let max_day = match m {
                1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
                4 | 6 | 9 | 11 => 30,
                2 if leap => 29,
                2 => 28,
                _ => 0,
            };
            day <= max_day
        }
        _ => false,
    }
}

fn portfolio_field(payload: &Value, existing: Option<&Value>, key: &str) -> Value {
    if payload.get(key).is_some() {
        payload[key].clone()
    } else {
        existing.map(|v| v[key].clone()).unwrap_or(Value::Null)
    }
}

fn normalize_portfolio_input(payload: &Value, existing: Option<&Value>, store: &Value) -> Result<Value, String> {
    let type_raw = portfolio_field(payload, existing, "type");
    let type_id = text(&type_raw).to_ascii_lowercase();
    let (type_label, behavior) = portfolio_type_info(store, &type_id)
        .ok_or_else(|| "PORTFOLIO_TYPE_INVALID".to_string())?;
    let name = clean_portfolio_text(&text(&portfolio_field(payload, existing, "name")), 120);
    if name.is_empty() { return Err("PORTFOLIO_NAME_REQUIRED".into()); }
    let symbol = clean_portfolio_text(&text(&portfolio_field(payload, existing, "symbol")), 32).to_ascii_uppercase();
    let quantity = portfolio_optional_number(&portfolio_field(payload, existing, "quantity"), "QUANTITY")?
        .unwrap_or(1.0);
    let avg_price = portfolio_optional_number(&portfolio_field(payload, existing, "avgPrice"), "AVG_PRICE")?;
    let principal = portfolio_optional_number(&portfolio_field(payload, existing, "principal"), "PRINCIPAL")?;
    if quantity == 0.0 && principal.unwrap_or(0.0) == 0.0 {
        return Err("PORTFOLIO_QUANTITY_REQUIRED".into());
    }
    let currency = {
        let raw = clean_portfolio_text(&text(&portfolio_field(payload, existing, "currency")), 12).to_ascii_uppercase();
        let c = if raw.is_empty() { "IDR".to_string() } else { raw };
        if c.len() < 2 || c.len() > 8 || !c.chars().all(|ch| ch.is_ascii_alphanumeric()) {
            return Err("PORTFOLIO_CURRENCY_INVALID".into());
        }
        c
    };
    let date_field = |key: &str, err: &str| -> Result<String, String> {
        let raw = clean_portfolio_text(&text(&portfolio_field(payload, existing, key)), 20);
        if raw.is_empty() { return Ok(String::new()); }
        if !portfolio_valid_date(&raw) { return Err(err.to_string()); }
        Ok(raw)
    };
    let purchase_date = date_field("purchaseDate", "PORTFOLIO_PURCHASE_DATE_INVALID")?;
    let maturity_date = date_field("maturityDate", "PORTFOLIO_MATURITY_DATE_INVALID")?;
    let next_coupon_date = date_field("nextCouponDate", "PORTFOLIO_NEXT_COUPON_DATE_INVALID")?;
    let manual_date = date_field("manualDate", "PORTFOLIO_MANUAL_DATE_INVALID")?;
    let coupon_rate = portfolio_optional_number(&portfolio_field(payload, existing, "couponRate"), "COUPON_RATE")?;
    let coupon_frequency_months = portfolio_optional_number(
        &portfolio_field(payload, existing, "couponFrequencyMonths"), "COUPON_FREQUENCY")?
        .unwrap_or(0.0).round() as i64;
    if !matches!(coupon_frequency_months, 0 | 1 | 2 | 3 | 4 | 6 | 12) {
        return Err("PORTFOLIO_COUPON_FREQUENCY_INVALID".into());
    }
    let manual_price = portfolio_optional_number(&portfolio_field(payload, existing, "manualPrice"), "MANUAL_PRICE")?;
    let manual_value = portfolio_optional_number(&portfolio_field(payload, existing, "manualValue"), "MANUAL_VALUE")?;
    if behavior == "manual" && (manual_value.unwrap_or(0.0) > 0.0 || manual_price.unwrap_or(0.0) > 0.0) && manual_date.is_empty() {
        return Err("PORTFOLIO_MANUAL_DATE_REQUIRED".into());
    }
    if behavior == "gold" && manual_price.unwrap_or(0.0) > 0.0 && manual_date.is_empty() {
        return Err("PORTFOLIO_MANUAL_DATE_REQUIRED".into());
    }
    let platform = clean_portfolio_text(&text(&portfolio_field(payload, existing, "platform")), 120);
    let notes = clean_portfolio_text(&text(&portfolio_field(payload, existing, "notes")), 500);
    let now = crate::now_ms() as i64;
    let created = existing.and_then(|v| v["createdAtMs"].as_i64()).unwrap_or(now);
    Ok(json!({
        "id": existing.map(|v| v["id"].clone()).unwrap_or(Value::Null),
        "type": type_id, "typeLabel": type_label, "behavior": behavior,
        "symbol": symbol, "name": name, "quantity": quantity, "avgPrice": avg_price,
        "principal": principal, "currency": currency, "purchaseDate": purchase_date,
        "maturityDate": maturity_date, "couponRate": coupon_rate,
        "couponFrequencyMonths": coupon_frequency_months, "nextCouponDate": next_coupon_date,
        "platform": platform, "notes": notes, "manualPrice": manual_price,
        "manualValue": manual_value, "manualDate": manual_date,
        "createdAtMs": created, "updatedAtMs": now,
    }))
}

pub fn portfolio_upsert(payload: &Value) -> Result<Value, String> {
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut store = portfolio_load_store();
    let id = text(&payload["id"]);
    let current_items = store["items"].as_array().cloned().unwrap_or_default();
    let pos = if id.is_empty() {
        None
    } else {
        Some(current_items.iter().position(|x| text(&x["id"]) == id).ok_or_else(|| "PORTFOLIO_NOT_FOUND".to_string())?)
    };
    let existing = pos.map(|p| current_items[p].clone());
    let mut item = normalize_portfolio_input(payload, existing.as_ref(), &store)?;
    let items = store["items"].as_array_mut().ok_or_else(|| "PORTFOLIO_STORE_INVALID".to_string())?;
    if let Some(p) = pos {
        item["id"] = json!(id);
        items[p] = item.clone();
    } else {
        if items.len() >= PORTFOLIO_MAX { return Err("PORTFOLIO_FULL".into()); }
        let now = crate::now_ms() as i64;
        let seed = format!("{now}-{}-{}-{}", item["type"], item["name"], items.len());
        let new_id = format!("pf_{}", &sha256_hex(seed.as_bytes())[..12]);
        item["id"] = json!(new_id);
        items.push(item.clone());
    }
    let raw_items = store["items"].clone();
    portfolio_save_store(&store)?;
    Ok(json!({"item": item, "items": raw_items}))
}

pub fn portfolio_delete(id: &str) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() { return Err("ID_REQUIRED".into()); }
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut store = portfolio_load_store();
    let items = store["items"].as_array_mut().ok_or_else(|| "PORTFOLIO_STORE_INVALID".to_string())?;
    let before = items.len();
    items.retain(|x| text(&x["id"]) != id);
    if items.len() == before { return Err("PORTFOLIO_NOT_FOUND".into()); }
    let raw_items = store["items"].clone();
    portfolio_save_store(&store)?;
    Ok(json!({"deleted": id, "items": raw_items}))
}

pub fn portfolio_type_upsert(payload: &Value) -> Result<Value, String> {
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut store = portfolio_load_store();
    let label = clean_portfolio_text(&text(&payload["label"]), 60);
    if label.is_empty() { return Err("PORTFOLIO_TYPE_LABEL_REQUIRED".into()); }
    if portfolio_builtin_types().iter().any(|(_, l, _, _)| l.eq_ignore_ascii_case(&label)) {
        return Err("PORTFOLIO_TYPE_DUPLICATE".into());
    }
    let id = text(&payload["id"]);
    let custom = store["customTypes"].as_array_mut().ok_or_else(|| "PORTFOLIO_STORE_INVALID".to_string())?;
    let pos = if id.is_empty() {
        custom.iter().position(|t| text(&t["label"]).eq_ignore_ascii_case(&label))
    } else {
        Some(custom.iter().position(|t| text(&t["id"]) == id).ok_or_else(|| "PORTFOLIO_TYPE_NOT_FOUND".to_string())?)
    };
    if let Some(p) = pos {
        if custom.iter().enumerate().any(|(i, t)| i != p && text(&t["label"]).eq_ignore_ascii_case(&label)) {
            return Err("PORTFOLIO_TYPE_DUPLICATE".into());
        }
        custom[p]["label"] = json!(label);
        custom[p]["updatedAtMs"] = json!(crate::now_ms() as i64);
        let item = custom[p].clone();
        let all = portfolio_types_json(&store);
        portfolio_save_store(&store)?;
        return Ok(json!({"type": item, "types": all}));
    }
    if custom.len() >= 60 { return Err("PORTFOLIO_TYPES_FULL".into()); }
    let now = crate::now_ms() as i64;
    let seed = format!("{now}-{label}-{}", custom.len());
    let new_id = format!("ct_{}", &sha256_hex(seed.as_bytes())[..10]);
    let item = json!({"id": new_id, "label": label, "createdAtMs": now, "updatedAtMs": now});
    custom.push(item.clone());
    let all = portfolio_types_json(&store);
    portfolio_save_store(&store)?;
    Ok(json!({"type": item, "types": all}))
}

pub fn portfolio_type_delete(id: &str) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() { return Err("ID_REQUIRED".into()); }
    if portfolio_builtin_types().iter().any(|(tid, _, _, _)| *tid == id) {
        return Err("PORTFOLIO_BUILTIN_TYPE_LOCKED".into());
    }
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut store = portfolio_load_store();
    if store["items"].as_array().map(|items| items.iter().any(|x| text(&x["type"]) == id)).unwrap_or(false) {
        return Err("PORTFOLIO_TYPE_IN_USE".into());
    }
    let custom = store["customTypes"].as_array_mut().ok_or_else(|| "PORTFOLIO_STORE_INVALID".to_string())?;
    let before = custom.len();
    custom.retain(|t| text(&t["id"]) != id);
    if custom.len() == before { return Err("PORTFOLIO_TYPE_NOT_FOUND".into()); }
    let all = portfolio_types_json(&store);
    portfolio_save_store(&store)?;
    Ok(json!({"deleted": id, "types": all}))
}

fn parse_f64(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok()))
        .filter(|n| n.is_finite())
}

fn yahoo_market_state(meta: &Value, now_ms: i64) -> (bool, String) {
    let regular = &meta["currentTradingPeriod"]["regular"];
    match (regular["start"].as_i64(), regular["end"].as_i64()) {
        (Some(start), Some(end)) => {
            let now_sec = now_ms / 1000;
            if now_sec < start || now_sec > end { (true, "closed".into()) } else { (false, "open".into()) }
        }
        _ => (false, "unknown".into()),
    }
}

fn parse_yahoo_chart(v: &Value, now_ms: i64) -> Result<RawQuote, String> {
    if v["chart"]["error"].is_object() { return Err("SOURCE_SYMBOL_INVALID".into()); }
    let meta = v["chart"]["result"].get(0).and_then(|r| r.get("meta"))
        .ok_or_else(|| "SOURCE_SYMBOL_INVALID".to_string())?;
    let price = parse_f64(&meta["regularMarketPrice"]).filter(|p| *p > 0.0)
        .ok_or_else(|| "SOURCE_PRICE_INVALID".to_string())?;
    let source_time_ms = meta["regularMarketTime"].as_i64()
        .map(|s| s.saturating_mul(1000)).filter(|t| *t > 0)
        .ok_or_else(|| "SOURCE_TIME_MISSING".to_string())?;
    let (market_closed, market_state) = yahoo_market_state(meta, now_ms);
    let currency = { let c = text(&meta["currency"]); if c.is_empty() { "USD".into() } else { c } };
    let source_name = { let s = text(&meta["shortName"]); if s.is_empty() { text(&meta["longName"]) } else { s } };
    Ok(RawQuote {
        price,
        change_pct: parse_f64(&meta["regularMarketChangePercent"]),
        currency,
        source_name,
        source_time_ms,
        market_closed,
        market_state,
    })
}

fn parse_binance_ticker(v: &Value, now_ms: i64) -> Result<RawQuote, String> {
    if v.get("code").and_then(|c| c.as_i64()).is_some() { return Err("SOURCE_SYMBOL_INVALID".into()); }
    let price = parse_f64(&v["lastPrice"]).filter(|p| *p > 0.0)
        .ok_or_else(|| "SOURCE_PRICE_INVALID".to_string())?;
    let source_time_ms = v["closeTime"].as_i64().filter(|t| *t > 0).unwrap_or(now_ms);
    Ok(RawQuote {
        price,
        change_pct: parse_f64(&v["priceChangePercent"]),
        currency: "USDT".into(),
        source_name: text(&v["symbol"]),
        source_time_ms,
        market_closed: false,
        market_state: "24x7".into(),
    })
}

fn fetch_stock_quote(agent: &ureq::Agent, symbol: &str) -> Result<RawQuote, String> {
    let encoded = symbol.replace('^', "%5E");
    let url = format!("https://query1.finance.yahoo.com/v8/finance/chart/{encoded}?interval=1m&range=1d");
    let resp = agent.get(&url).set("User-Agent", "Mozilla/5.0")
        .timeout(Duration::from_secs(4)).call()
        .map_err(|e| match e {
            ureq::Error::Status(404, _) => "SOURCE_SYMBOL_INVALID".to_string(),
            ureq::Error::Status(code, _) => format!("SOURCE_HTTP_{code}"),
            _ => "SOURCE_UNREACHABLE".to_string(),
        })?;
    let v: Value = resp.into_json().map_err(|_| "SOURCE_BAD_RESPONSE".to_string())?;
    parse_yahoo_chart(&v, crate::now_ms() as i64)
}

fn fetch_crypto_quote(agent: &ureq::Agent, symbol: &str) -> Result<RawQuote, String> {
    let urls = [
        format!("https://api.binance.com/api/v3/ticker/24hr?symbol={symbol}"),
        format!("https://data-api.binance.vision/api/v3/ticker/24hr?symbol={symbol}"),
    ];
    let mut last_err = "SOURCE_UNREACHABLE".to_string();
    for url in urls {
        let resp = match agent.get(&url).timeout(Duration::from_secs(4)).call() {
            Ok(r) => r,
            Err(ureq::Error::Status(400, _)) => return Err("SOURCE_SYMBOL_INVALID".into()),
            Err(ureq::Error::Status(code, _)) => { last_err = format!("SOURCE_HTTP_{code}"); continue; }
            Err(_) => { last_err = "SOURCE_UNREACHABLE".into(); continue; }
        };
        let v: Value = resp.into_json().map_err(|_| "SOURCE_BAD_RESPONSE".to_string())?;
        if v.get("code").and_then(|c| c.as_i64()).is_some() {
            last_err = "SOURCE_SYMBOL_INVALID".into();
            continue;
        }
        return parse_binance_ticker(&v, crate::now_ms() as i64);
    }
    Err(last_err)
}

fn quote_freshness(kind: &str, source_time_ms: i64, market_closed: bool, now_ms: i64) -> (&'static str, Option<&'static str>, i64) {
    let age_ms = now_ms.saturating_sub(source_time_ms).max(0);
    if market_closed {
        return ("stale", Some("Pasar tutup"), age_ms);
    }
    let limit = if kind == "crypto" { CRYPTO_STALE_AFTER_MS } else { STOCK_STALE_AFTER_MS };
    if age_ms > limit {
        ("stale", Some("Data sumber terlambat"), age_ms)
    } else {
        ("live", None, age_ms)
    }
}

fn source_label(kind: &str) -> &'static str {
    if kind == "stock" { "Yahoo Finance Chart" } else { "Binance Public Market Data" }
}

fn quote_success_json(item: &Value, entry: &QuoteCacheEntry, now_ms: i64, fetch_error: Option<&str>) -> Value {
    let kind = text(&item["kind"]);
    let (status, natural_reason, age_ms) = quote_freshness(
        &kind, entry.raw.source_time_ms, entry.raw.market_closed, now_ms);
    let (status, stale_reason) = if fetch_error.is_some() {
        let reason = if entry.raw.market_closed { "Gagal memperbarui sumber; pasar tutup" } else { "Gagal memperbarui sumber" };
        ("stale", Some(reason))
    } else {
        (status, natural_reason)
    };
    let mut out = json!({
        "id": item["id"], "kind": item["kind"], "symbol": item["symbol"],
        "providerSymbol": item["providerSymbol"], "name": item["name"],
        "price": entry.raw.price, "changePct": entry.raw.change_pct,
        "currency": entry.raw.currency, "sourceName": entry.raw.source_name,
        "status": status, "stale": status != "live", "staleReason": stale_reason,
        "source": source_label(&kind), "sourceTimeMs": entry.raw.source_time_ms,
        "fetchedAtMs": entry.fetched_at_ms, "ageMs": age_ms, "marketState": entry.raw.market_state,
    });
    if let Some(err) = fetch_error { out["error"] = json!(err); }
    out
}

fn quote_unavailable_json(item: &Value, error: &str) -> Value {
    let kind = text(&item["kind"]);
    json!({
        "id": item["id"], "kind": item["kind"], "symbol": item["symbol"],
        "providerSymbol": item["providerSymbol"], "name": item["name"],
        "price": null, "changePct": null, "currency": null, "sourceName": null,
        "status": "unavailable", "stale": true, "staleReason": "Gagal ambil data",
        "error": error, "source": source_label(&kind), "sourceTimeMs": null,
        "fetchedAtMs": null, "ageMs": null, "marketState": "unknown",
    })
}

pub fn market_value() -> Value {
    let items = watchlist_load();
    let now_ms = crate::now_ms() as i64;
    let mut keys: Vec<(String, String, String)> = Vec::new();
    if let Ok(cache) = quote_cache().lock() {
        for item in &items {
            let id = text(&item["id"]);
            let kind = text(&item["kind"]);
            let provider = text(&item["providerSymbol"]);
            let fresh = cache.get(&id).map(|c|
                c.provider_symbol == provider && now_ms.saturating_sub(c.fetched_at_ms) < QUOTE_CACHE_TTL_MS
            ).unwrap_or(false);
            if !fresh && !id.is_empty() && !provider.is_empty() {
                keys.push((id, kind, provider));
            }
        }
    }
    let mut errors: HashMap<String, String> = HashMap::new();
    if !keys.is_empty() {
        let agent = crate::https_agent();
        let results = std::thread::scope(|scope| {
            let mut handles = Vec::new();
            for (id, kind, provider) in keys {
                let thread_agent = agent.clone();
                let id2 = id.clone();
                let h = scope.spawn(move || {
                    let result = if kind == "stock" {
                        fetch_stock_quote(&thread_agent, &provider)
                    } else {
                        fetch_crypto_quote(&thread_agent, &provider)
                    };
                    (id2, provider, result)
                });
                handles.push((id, h));
            }
            let mut out = Vec::new();
            for (id, h) in handles {
                match h.join() {
                    Ok(v) => out.push(v),
                    Err(_) => out.push((id, String::new(), Err("SOURCE_WORKER_FAILED".to_string()))),
                }
            }
            out
        });
        if let Ok(mut cache) = quote_cache().lock() {
            for (id, provider, result) in results {
                match result {
                    Ok(raw) => { cache.insert(id, QuoteCacheEntry { provider_symbol: provider, fetched_at_ms: now_ms, raw }); }
                    Err(err) => { errors.insert(id, err); }
                }
            }
        }
    }
    let mut quotes = Vec::new();
    let cache = quote_cache().lock().unwrap_or_else(|e| e.into_inner());
    for item in &items {
        let id = text(&item["id"]);
        let provider = text(&item["providerSymbol"]);
        let entry = cache.get(&id).filter(|c| c.provider_symbol == provider);
        let err = errors.get(&id).map(|s| s.as_str());
        let quote = match entry {
            Some(entry) => quote_success_json(item, entry, now_ms, err),
            None => quote_unavailable_json(item, err.unwrap_or("QUOTE_PENDING")),
        };
        quotes.push(quote);
    }
    json!({
        "items": items, "quotes": quotes, "generatedAtMs": now_ms,
        "cacheTtlMs": QUOTE_CACHE_TTL_MS,
        "staleAfterMs": {"stock": STOCK_STALE_AFTER_MS, "crypto": CRYPTO_STALE_AFTER_MS},
        "sources": [
            {"id": "stocks", "label": "Yahoo Finance Chart", "access": "publik gratis, tanpa API key",
             "url": "https://finance.yahoo.com/"},
            {"id": "crypto", "label": "Binance Public Market Data", "access": "publik gratis, tanpa API key",
             "url": "https://www.binance.com/en/markets"},
        ],
    })
}

fn portfolio_days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 { 29 } else { 28 },
        _ => 30,
    }
}

fn portfolio_days_from_date(s: &str) -> Option<i64> {
    if !portfolio_valid_date(s) { return None; }
    let y = s[0..4].parse::<i32>().ok()?;
    let m = s[5..7].parse::<u32>().ok()?;
    let d = s[8..10].parse::<u32>().ok()?;
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let mp = if m > 2 { m as i32 - 3 } else { m as i32 + 9 };
    let doy = (153 * mp + 2) / 5 + d as i32 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era as i64 * 146_097 + doe as i64 - 719_468)
}

fn portfolio_date_from_days(z: i64) -> String {
    let z2 = z + 719_468;
    let era = if z2 >= 0 { z2 } else { z2 - 146_096 } / 146_097;
    let doe = z2 - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", y + if m <= 2 { 1 } else { 0 }, m, d)
}

fn portfolio_add_months(date: &str, months: i64) -> Option<String> {
    if !portfolio_valid_date(date) { return None; }
    let y = date[0..4].parse::<i32>().ok()?;
    let m = date[5..7].parse::<u32>().ok()? as i64;
    let d = date[8..10].parse::<u32>().ok()?;
    let total = y as i64 * 12 + (m - 1) + months;
    let y2 = total.div_euclid(12) as i32;
    let m2 = (total.rem_euclid(12) + 1) as u32;
    let d2 = d.min(portfolio_days_in_month(y2, m2));
    Some(format!("{y2:04}-{m2:02}-{d2:02}"))
}

fn portfolio_today_days(now_ms: i64) -> i64 {
    (now_ms + 7 * 3_600_000).div_euclid(86_400_000)
}

#[derive(Clone)]
struct FxRate {
    rate: f64,
    source: String,
    timestamp_ms: i64,
    age_ms: i64,
    stale: bool,
    stale_reason: Option<String>,
    legs: Vec<Value>,
}

fn fx_cache_key(from: &str, to: &str) -> String {
    format!("fx:{from}:{to}")
}

fn is_crypto_currency(c: &str) -> bool {
    matches!(c, "USDT" | "USDC" | "BUSD")
}

fn fetch_fx_leg(agent: &ureq::Agent, from: &str, to: &str) -> Result<(f64, i64, String, Value), String> {
    if from == to { return Ok((1.0, crate::now_ms() as i64, "Identitas mata uang".into(), json!({"from":from,"to":to,"rate":1.0,"source":"Identitas mata uang"}))); }
    let pair = if is_crypto_currency(from) && to == "USD" {
        format!("{from}-USD")
    } else if from == "USD" && is_crypto_currency(to) {
        format!("{to}-USD")
    } else if is_crypto_currency(from) || is_crypto_currency(to) {
        return Err("FX_COMPOUND_REQUIRED".into());
    } else {
        format!("{from}{to}=X")
    };
    let raw = match fetch_stock_quote(agent, &pair) {
        Ok(r) => r,
        Err(_) if !is_crypto_currency(from) && !is_crypto_currency(to) => {
            let inv_pair = format!("{to}{from}=X");
            let inv = fetch_stock_quote(agent, &inv_pair).map_err(|_| "FX_UNAVAILABLE".to_string())?;
            if inv.price <= 0.0 { return Err("FX_UNAVAILABLE".into()); }
            let rate = 1.0 / inv.price;
            return Ok((rate, inv.source_time_ms, "Yahoo Finance Chart".into(),
                json!({"from":from,"to":to,"rate":rate,"source":"Yahoo Finance Chart","symbol":inv_pair,
                       "timestampMs":inv.source_time_ms,"inverted":true})));
        }
        Err(_) => return Err("FX_UNAVAILABLE".into()),
    };
    if raw.price <= 0.0 { return Err("FX_UNAVAILABLE".into()); }
    let (rate, inverted) = if from == "USD" && is_crypto_currency(to) {
        (1.0 / raw.price, true)
    } else {
        (raw.price, false)
    };
    Ok((rate, raw.source_time_ms, source_label("stock").to_string(),
        json!({"from":from,"to":to,"rate":rate,"source":source_label("stock"),"symbol":pair,
               "timestampMs":raw.source_time_ms,"inverted":inverted})))
}

fn load_fx_rate(agent: &ureq::Agent, from: &str, to: &str, now_ms: i64) -> Result<FxRate, String> {
    let from = from.to_ascii_uppercase();
    let to = to.to_ascii_uppercase();
    if from == to {
        return Ok(FxRate { rate: 1.0, source: "Identitas mata uang".into(), timestamp_ms: now_ms,
            age_ms: 0, stale: false, stale_reason: None, legs: vec![] });
    }
    let key = fx_cache_key(&from, &to);
    if let Ok(cache) = quote_cache().lock() {
        if let Some(entry) = cache.get(&key) {
            if entry.provider_symbol == format!("{from}:{to}")
                && now_ms.saturating_sub(entry.fetched_at_ms) < PORTFOLIO_QUOTE_TTL_MS
            {
                let age_ms = now_ms.saturating_sub(entry.raw.source_time_ms).max(0);
                let stale = age_ms > FX_STALE_AFTER_MS;
                return Ok(FxRate { rate: entry.raw.price, source: entry.raw.source_name.clone(),
                    timestamp_ms: entry.raw.source_time_ms, age_ms,
                    stale, stale_reason: if stale { Some("Kurs terlambat".into()) } else { None },
                    legs: vec![] });
            }
        }
    }
    let mut legs: Vec<Value> = Vec::new();
    let compound = (is_crypto_currency(&from) && to != "USD")
        || (is_crypto_currency(&to) && from != "USD");
    let (rate, ts, source) = if compound {
        let leg1 = fetch_fx_leg(agent, &from, "USD")?;
        let leg2 = fetch_fx_leg(agent, "USD", &to)?;
        legs.push(leg1.3.clone());
        legs.push(leg2.3.clone());
        (leg1.0 * leg2.0, leg1.1.min(leg2.1), format!("{} + {}", leg1.2, leg2.2))
    } else {
        let leg = fetch_fx_leg(agent, &from, &to)?;
        legs.push(leg.3.clone());
        (leg.0, leg.1, leg.2)
    };
    if !rate.is_finite() || rate <= 0.0 { return Err("FX_UNAVAILABLE".into()); }
    let age_ms = now_ms.saturating_sub(ts).max(0);
    let stale = age_ms > FX_STALE_AFTER_MS;
    let fx = FxRate { rate, source: source.clone(), timestamp_ms: ts, age_ms, stale,
        stale_reason: if stale { Some("Kurs terlambat".into()) } else { None }, legs };
    if let Ok(mut cache) = quote_cache().lock() {
        cache.insert(key, QuoteCacheEntry {
            provider_symbol: format!("{from}:{to}"), fetched_at_ms: now_ms,
            raw: RawQuote { price: rate, change_pct: None, currency: to.clone(),
                source_name: source, source_time_ms: ts, market_closed: false,
                market_state: "fx".into() },
        });
    }
    Ok(fx)
}

fn fx_for(agent: &ureq::Agent, from: &str, to: &str, now_ms: i64,
          memo: &mut HashMap<String, Result<FxRate, String>>) -> Result<FxRate, String> {
    let key = format!("{from}->{to}");
    if let Some(v) = memo.get(&key) { return v.clone(); }
    let result = load_fx_rate(agent, from, to, now_ms);
    memo.insert(key, result.clone());
    result
}

fn fx_json(fx: &FxRate, from: &str, to: &str) -> Value {
    json!({"from": from, "to": to, "rate": fx.rate, "source": fx.source,
           "timestampMs": fx.timestamp_ms, "ageMs": fx.age_ms, "stale": fx.stale,
           "staleReason": fx.stale_reason, "legs": fx.legs})
}

fn portfolio_fixed_metrics(item: &Value, principal: f64, now_ms: i64) -> Value {
    let today = portfolio_today_days(now_ms);
    let start = text(&item["purchaseDate"]);
    let start_days = portfolio_days_from_date(&start);
    let maturity = text(&item["maturityDate"]);
    let maturity_days = portfolio_days_from_date(&maturity);
    let elapsed_to = maturity_days.map(|m| m.min(today)).unwrap_or(today);
    let elapsed = start_days.map(|s| (elapsed_to - s).max(0)).unwrap_or(0);
    let coupon_rate = num(&item["couponRate"]);
    let accrued = if principal > 0.0 && coupon_rate > 0.0 && elapsed > 0 {
        principal * (coupon_rate / 100.0) * (elapsed as f64 / 365.0)
    } else { 0.0 };
    let days_to_maturity = maturity_days.map(|m| m - today);
    let stored_next = text(&item["nextCouponDate"]);
    let freq = item["couponFrequencyMonths"].as_i64().unwrap_or(0);
    let mut next_coupon = if stored_next.is_empty() { String::new() } else { stored_next.clone() };
    let mut next_estimated = false;
    if next_coupon.is_empty() && freq > 0 {
        if let Some(s) = start_days {
            for i in 1..=2400i64 {
                if let Some(candidate) = portfolio_add_months(&start, freq * i) {
                    if let Some(days) = portfolio_days_from_date(&candidate) {
                        if days > today {
                            next_coupon = candidate;
                            next_estimated = true;
                            break;
                        }
                        if days <= s { break; }
                    }
                } else { break; }
            }
        }
    }
    json!({
        "principal": principal,
        "accruedInterest": (accrued * 100.0).round() / 100.0,
        "estimate": coupon_rate > 0.0 && principal > 0.0 && elapsed > 0,
        "estimateLabel": "Perkiraan bunga berjalan, bukan janji hasil",
        "daysAccrued": elapsed,
        "maturityDate": maturity,
        "daysToMaturity": days_to_maturity,
        "nextCouponDate": if next_coupon.is_empty() { Value::Null } else { json!(next_coupon) },
        "nextCouponEstimated": next_estimated,
        "couponRate": coupon_rate,
        "couponFrequencyMonths": freq,
    })
}

fn portfolio_quote_plan(item: &Value, behavior: &str) -> Result<Option<(String, String, String)>, String> {
    if behavior == "gold" {
        if item["manualPrice"].as_f64().unwrap_or(0.0) > 0.0 { return Ok(None); }
        return Ok(Some(("pfq:gold".into(), "gold".into(), "GC=F".into())));
    }
    let kind = match behavior {
        "market_stock" => "stock",
        "market_crypto" => "crypto",
        _ => return Ok(None),
    };
    let symbol = text(&item["symbol"]);
    if symbol.is_empty() { return Err("PORTFOLIO_SYMBOL_REQUIRED".into()); }
    let (_, _, provider, _) = normalize_watch_input(&json!({"kind": kind, "symbol": symbol}))?;
    let id = text(&item["id"]);
    Ok(Some((format!("pfq:{id}"), kind.to_string(), provider)))
}

fn portfolio_prepare_quotes(items: &[Value], agent: &ureq::Agent, now_ms: i64)
    -> (HashMap<String, Result<(String, String, String), String>>, HashMap<String, QuoteCacheEntry>, HashMap<String, String>)
{
    let mut plans: HashMap<String, Result<(String, String, String), String>> = HashMap::new();
    let mut unique: HashMap<String, (String, String)> = HashMap::new();
    for item in items {
        let id = text(&item["id"]);
        let plan = portfolio_quote_plan(item, &text(&item["behavior"]));
        match plan {
            Ok(Some((key, kind, provider))) => {
                unique.entry(key.clone()).or_insert((kind.clone(), provider.clone()));
                plans.insert(id, Ok((key, kind, provider)));
            }
            Ok(None) => {}
            Err(e) => { plans.insert(id, Err(e)); }
        }
    }
    let mut missing: Vec<(String, String, String)> = Vec::new();
    {
        let cache = quote_cache().lock().unwrap_or_else(|e| e.into_inner());
        for (key, (kind, provider)) in &unique {
            let fresh = cache.get(key).map(|c| c.provider_symbol == *provider
                && now_ms.saturating_sub(c.fetched_at_ms) < PORTFOLIO_QUOTE_TTL_MS).unwrap_or(false);
            if !fresh { missing.push((key.clone(), kind.clone(), provider.clone())); }
        }
    }
    let mut errors: HashMap<String, String> = HashMap::new();
    if !missing.is_empty() {
        let results = std::thread::scope(|scope| {
            let mut handles = Vec::new();
            for (key, kind, provider) in missing {
                let thread_agent = agent.clone();
                let key2 = key.clone();
                let provider2 = provider.clone();
                let h = scope.spawn(move || {
                    let result = if kind == "gold" || kind == "stock" {
                        fetch_stock_quote(&thread_agent, &provider2)
                    } else {
                        fetch_crypto_quote(&thread_agent, &provider2)
                    };
                    (key2, provider2, result)
                });
                handles.push((key, h));
            }
            let mut out = Vec::new();
            for (key, h) in handles {
                match h.join() {
                    Ok(v) => out.push(v),
                    Err(_) => out.push((key, String::new(), Err("SOURCE_WORKER_FAILED".to_string()))),
                }
            }
            out
        });
        let mut cache = quote_cache().lock().unwrap_or_else(|e| e.into_inner());
        for (key, provider, result) in results {
            match result {
                Ok(raw) => { cache.insert(key, QuoteCacheEntry { provider_symbol: provider, fetched_at_ms: now_ms, raw }); }
                Err(err) => { errors.insert(key, err); }
            }
        }
    }
    let mut snapshot: HashMap<String, QuoteCacheEntry> = HashMap::new();
    {
        let cache = quote_cache().lock().unwrap_or_else(|e| e.into_inner());
        for key in unique.keys() {
            if let Some(entry) = cache.get(key) { snapshot.insert(key.clone(), entry.clone()); }
        }
    }
    (plans, snapshot, errors)
}

fn portfolio_convert_value(agent: &ureq::Agent, memo: &mut HashMap<String, Result<FxRate, String>>,
                           value: f64, from: &str, to: &str, now_ms: i64) -> Result<(f64, FxRate), String> {
    let fx = fx_for(agent, from, to, now_ms, memo)?;
    Ok((value * fx.rate, fx))
}

fn round2(v: f64) -> f64 { (v * 100.0).round() / 100.0 }

#[derive(Default)]
struct PortfolioGroup {
    label: String,
    behavior: String,
    count: i64,
    total: f64,
    cost: f64,
    profit: f64,
    stale: bool,
    manual: bool,
    partial: bool,
    unconverted: i64,
}

fn portfolio_position_json(item: &Value, report_cur: &str, agent: &ureq::Agent, now_ms: i64,
                           plans: &HashMap<String, Result<(String, String, String), String>>,
                           quotes: &HashMap<String, QuoteCacheEntry>, quote_errors: &HashMap<String, String>,
                           memo: &mut HashMap<String, Result<FxRate, String>>) -> Value {
    let mut out = item.clone();
    let behavior = text(&item["behavior"]);
    let id = text(&item["id"]);
    let quantity = item["quantity"].as_f64().unwrap_or(1.0);
    let avg_price = item["avgPrice"].as_f64().unwrap_or(0.0);
    let principal = item["principal"].as_f64().unwrap_or(0.0);
    let currency = text(&item["currency"]);
    let fixed = behavior == "fixed";
    let cost = if fixed && principal > 0.0 { principal } else { quantity * avg_price };
    for key in ["value", "price", "profit", "profitPct", "allocationPct", "staleReason", "source",
                "sourceTimeMs", "fetchedAtMs", "ageMs", "fx", "conversionNote", "reportValue",
                "reportCost", "reportProfit", "reportFx", "error"] {
        out[key] = Value::Null;
    }
    out["cost"] = json!(round2(cost));
    out["reportCurrency"] = json!(report_cur);
    out["status"] = json!("unavailable");
    out["stale"] = json!(true);
    out["manual"] = json!(false);
    out["estimated"] = json!(false);
    out["converted"] = json!(false);
    out["unconverted"] = json!(false);
    out["reportConverted"] = json!(false);
    out["partial"] = json!(true);
    out["valueCurrency"] = json!(currency);
    out["priceCurrency"] = json!(currency);

    if fixed {
        let principal_value = if principal > 0.0 { principal } else { quantity * avg_price };
        if principal_value > 0.0 {
            let metrics = portfolio_fixed_metrics(item, principal_value, now_ms);
            if let Some(obj) = metrics.as_object() {
                for (k, v) in obj { out[k] = v.clone(); }
            }
            let accrued = metrics["accruedInterest"].as_f64().unwrap_or(0.0);
            out["value"] = json!(round2(principal_value + accrued));
            out["price"] = Value::Null;
            out["valueCurrency"] = json!(currency);
            out["priceCurrency"] = json!(currency);
            out["status"] = json!("fixed");
            out["stale"] = json!(false);
            out["source"] = json!("Nilai pokok dan perkiraan bunga dari Core");
            out["fetchedAtMs"] = json!(now_ms);
            out["converted"] = json!(true);
            out["estimated"] = json!(metrics["estimate"].as_bool().unwrap_or(false));
        } else {
            out["error"] = json!("PORTFOLIO_PRINCIPAL_REQUIRED");
            out["staleReason"] = json!("Pokok belum diisi");
        }
    } else if behavior == "manual" {
        let manual_value = item["manualValue"].as_f64().filter(|v| *v > 0.0);
        let manual_price = item["manualPrice"].as_f64().filter(|v| *v > 0.0);
        let value = manual_value.or_else(|| manual_price.map(|p| p * quantity));
        if let Some(v) = value {
            let manual_date = text(&item["manualDate"]);
            let ts = portfolio_days_from_date(&manual_date).map(|d| d * 86_400_000);
            out["value"] = json!(round2(v));
            out["price"] = json!(round2(manual_price.unwrap_or_else(|| if quantity > 0.0 { v / quantity } else { v })));
            out["valueCurrency"] = json!(currency);
            out["priceCurrency"] = json!(currency);
            out["status"] = json!("manual");
            out["stale"] = json!(false);
            out["manual"] = json!(true);
            out["source"] = json!("Taksiran manual owner");
            out["sourceTimeMs"] = ts.map(|x| json!(x)).unwrap_or(Value::Null);
            out["ageMs"] = ts.map(|x| json!(now_ms.saturating_sub(x).max(0))).unwrap_or(Value::Null);
            out["converted"] = json!(true);
            out["manualDateMissing"] = json!(manual_date.is_empty());
        } else {
            out["error"] = json!("PORTFOLIO_MANUAL_VALUE_REQUIRED");
            out["staleReason"] = json!("Nilai manual belum diisi");
        }
    } else if behavior == "gold" {
        let manual_price = item["manualPrice"].as_f64().filter(|v| *v > 0.0);
        if let Some(mp) = manual_price {
            let manual_date = text(&item["manualDate"]);
            let ts = portfolio_days_from_date(&manual_date).map(|d| d * 86_400_000);
            out["price"] = json!(round2(mp));
            out["value"] = json!(round2(mp * quantity));
            out["priceCurrency"] = json!(currency);
            out["valueCurrency"] = json!(currency);
            out["status"] = json!("manual");
            out["stale"] = json!(false);
            out["manual"] = json!(true);
            out["source"] = json!("Harga emas manual owner");
            out["sourceTimeMs"] = ts.map(|x| json!(x)).unwrap_or(Value::Null);
            out["ageMs"] = ts.map(|x| json!(now_ms.saturating_sub(x).max(0))).unwrap_or(Value::Null);
            out["converted"] = json!(true);
            out["manualDateMissing"] = json!(manual_date.is_empty());
        } else {
            let plan = plans.get(&id).and_then(|r| r.as_ref().ok());
            let key = plan.map(|p| p.0.as_str()).unwrap_or("pfq:gold");
            if let Some(entry) = quotes.get(key) {
                let quote_cur = entry.raw.currency.clone();
                let price_gram = entry.raw.price / TROY_OUNCE_GRAMS;
                let (status, natural_reason, age_ms) = quote_freshness("stock", entry.raw.source_time_ms, entry.raw.market_closed, now_ms);
                let fetch_err = quote_errors.get(key).map(|s| s.as_str());
                let (status, stale_reason) = if fetch_err.is_some() {
                    ("stale", Some(if entry.raw.market_closed { "Gagal memperbarui sumber; pasar tutup" } else { "Gagal memperbarui sumber" }))
                } else { (status, natural_reason) };
                out["status"] = json!(status);
                out["stale"] = json!(status != "live");
                out["staleReason"] = stale_reason.map(|s| json!(s)).unwrap_or(Value::Null);
                out["source"] = json!("Yahoo Finance Chart · GC=F per gram");
                out["sourceTimeMs"] = json!(entry.raw.source_time_ms);
                out["fetchedAtMs"] = json!(entry.fetched_at_ms);
                out["ageMs"] = json!(age_ms);
                out["quotePrice"] = json!(entry.raw.price);
                out["quoteCurrency"] = json!(quote_cur);
                out["quoteUnit"] = json!("troy ounce");
                let mut price = price_gram;
                let mut value_cur = quote_cur.clone();
                let mut converted = quote_cur == currency;
                if !converted {
                    match fx_for(agent, &quote_cur, &currency, now_ms, memo) {
                        Ok(fx) => {
                            price = price_gram * fx.rate;
                            out["fx"] = fx_json(&fx, &quote_cur, &currency);
                            if fx.stale {
                                out["stale"] = json!(true);
                                if out["staleReason"].is_null() { out["staleReason"] = json!(fx.stale_reason); }
                            }
                            value_cur = currency.clone();
                            converted = true;
                        }
                        Err(_) => {
                            out["converted"] = json!(false);
                            out["unconverted"] = json!(true);
                            out["conversionNote"] = json!(format!("Belum terkonversi: kurs {quote_cur} ke {currency} tidak tersedia"));
                        }
                    }
                }
                out["price"] = json!(round2(price));
                out["priceCurrency"] = json!(value_cur);
                out["value"] = json!(round2(price * quantity));
                out["valueCurrency"] = json!(value_cur);
                if converted { out["converted"] = json!(true); }
            } else {
                out["error"] = json!(quote_errors.get(key).cloned().unwrap_or_else(|| "QUOTE_PENDING".into()));
                out["staleReason"] = json!("Harga emas belum tersedia");
            }
        }
    } else if behavior == "market_stock" || behavior == "market_crypto" {
        let kind = if behavior == "market_crypto" { "crypto" } else { "stock" };
        let plan: Result<&(String, String, String), String> = match plans.get(&id) {
            Some(Ok(p)) => Ok(p),
            Some(Err(e)) => Err(e.clone()),
            None => Err("QUOTE_PENDING".into()),
        };
        match plan {
            Ok((key, _kind, provider)) => {
                let key = key.as_str();
                if let Some(entry) = quotes.get(key) {
                    let quote_cur = entry.raw.currency.clone();
                    let quote_price = entry.raw.price;
                    let (status, natural_reason, age_ms) = quote_freshness(kind, entry.raw.source_time_ms, entry.raw.market_closed, now_ms);
                    let fetch_err = quote_errors.get(key).map(|s| s.as_str());
                    let (status, stale_reason) = if fetch_err.is_some() {
                        ("stale", Some(if entry.raw.market_closed { "Gagal memperbarui sumber; pasar tutup" } else { "Gagal memperbarui sumber" }))
                    } else { (status, natural_reason) };
                    out["providerSymbol"] = json!(provider);
                    out["status"] = json!(status);
                    out["stale"] = json!(status != "live");
                    out["staleReason"] = stale_reason.map(|s| json!(s)).unwrap_or(Value::Null);
                    out["source"] = json!(source_label(kind));
                    out["sourceTimeMs"] = json!(entry.raw.source_time_ms);
                    out["fetchedAtMs"] = json!(entry.fetched_at_ms);
                    out["ageMs"] = json!(age_ms);
                    out["marketState"] = json!(entry.raw.market_state);
                    out["quotePrice"] = json!(quote_price);
                    out["quoteCurrency"] = json!(quote_cur);
                    let mut price = quote_price;
                    let mut value_cur = quote_cur.clone();
                    let mut converted = quote_cur == currency;
                    if !converted {
                        match fx_for(agent, &quote_cur, &currency, now_ms, memo) {
                            Ok(fx) => {
                                price = quote_price * fx.rate;
                                out["fx"] = fx_json(&fx, &quote_cur, &currency);
                                if fx.stale {
                                    out["stale"] = json!(true);
                                    if out["staleReason"].is_null() { out["staleReason"] = json!(fx.stale_reason); }
                                }
                                value_cur = currency.clone();
                                converted = true;
                            }
                            Err(_) => {
                                out["unconverted"] = json!(true);
                                out["conversionNote"] = json!(format!("Belum terkonversi: kurs {quote_cur} ke {currency} tidak tersedia"));
                            }
                        }
                    }
                    out["price"] = json!(round2(price));
                    out["priceCurrency"] = json!(value_cur);
                    out["value"] = json!(round2(price * quantity));
                    out["valueCurrency"] = json!(value_cur);
                    if converted { out["converted"] = json!(true); }
                } else {
                    out["error"] = json!(quote_errors.get(key).cloned().unwrap_or_else(|| "QUOTE_PENDING".into()));
                    out["staleReason"] = json!("Harga belum tersedia");
                }
            }
            Err(e) => {
                out["error"] = json!(e);
                out["staleReason"] = json!("Simbol atau kode belum diisi");
            }
        }
    }

    let value_opt = out["value"].as_f64();
    let converted = out["converted"].as_bool().unwrap_or(false);
    if let Some(value) = value_opt {
        if converted && cost > 0.0 {
            let profit = value - cost;
            out["profit"] = json!(round2(profit));
            out["profitPct"] = json!(round2(profit / cost * 100.0));
        }
        let value_cur = text(&out["valueCurrency"]).to_ascii_uppercase();
        match portfolio_convert_value(agent, memo, value, &value_cur, report_cur, now_ms) {
            Ok((report_value, fx)) => {
                out["reportValue"] = json!(round2(report_value));
                out["reportConverted"] = json!(true);
                if value_cur != report_cur {
                    out["reportFx"] = fx_json(&fx, &value_cur, report_cur);
                }
                if fx.stale {
                    out["stale"] = json!(true);
                    if out["staleReason"].is_null() { out["staleReason"] = json!(fx.stale_reason); }
                }
            }
            Err(e) => {
                out["unconverted"] = json!(true);
                out["reportConversionError"] = json!(e);
                if out["conversionNote"].is_null() {
                    out["conversionNote"] = json!(format!("Belum terkonversi ke {report_cur}"));
                }
            }
        }
    }
    if cost > 0.0 {
        match portfolio_convert_value(agent, memo, cost, &currency, report_cur, now_ms) {
            Ok((report_cost, fx)) => {
                out["reportCost"] = json!(round2(report_cost));
                if cost > 0.0 && !converted { out["reportCost"] = json!(round2(report_cost)); }
                if fx.stale && out["stale"].as_bool() == Some(false) {
                    out["stale"] = json!(true);
                    if out["staleReason"].is_null() { out["staleReason"] = json!(fx.stale_reason); }
                }
            }
            Err(_) => { out["reportCost"] = Value::Null; }
        }
    } else {
        out["reportCost"] = json!(0.0);
    }
    if let (Some(rv), Some(rc)) = (out["reportValue"].as_f64(), out["reportCost"].as_f64()) {
        if converted && cost > 0.0 { out["reportProfit"] = json!(round2(rv - rc)); }
    }
    let partial = out["value"].is_null()
        || !converted
        || out["reportValue"].is_null()
        || out["reportCost"].is_null()
        || out["status"].as_str().unwrap_or("") == "unavailable";
    out["partial"] = json!(partial);
    out
}

pub fn portfolio_view() -> Value {
    let store = portfolio_load_store();
    let finance_store = load_store();
    let report_cur = {
        let c = text(&finance_store["settings"]["Currency"]).to_ascii_uppercase();
        if c.is_empty() { "IDR".to_string() } else { c }
    };
    let now_ms = crate::now_ms() as i64;
    let items: Vec<Value> = store["items"].as_array().cloned().unwrap_or_default();
    let agent = crate::https_agent();
    let (plans, quotes, quote_errors) = portfolio_prepare_quotes(&items, &agent, now_ms);
    let mut memo: HashMap<String, Result<FxRate, String>> = HashMap::new();
    let mut positions: Vec<Value> = items.iter().map(|item| {
        portfolio_position_json(item, &report_cur, &agent, now_ms, &plans, &quotes, &quote_errors, &mut memo)
    }).collect();

    let mut total_value = 0.0f64;
    let mut total_cost = 0.0f64;
    let mut total_profit = 0.0f64;
    let mut stale = false;
    let mut manual = false;
    let mut has_estimate = false;
    let mut partial = false;
    let mut unconverted_count = 0i64;
    let mut unavailable_count = 0i64;
    for p in &positions {
        if let Some(v) = p["reportValue"].as_f64() { total_value += v; }
        if let Some(v) = p["reportCost"].as_f64() { total_cost += v; }
        if let Some(v) = p["reportProfit"].as_f64() { total_profit += v; }
        stale |= p["stale"].as_bool().unwrap_or(false);
        manual |= p["manual"].as_bool().unwrap_or(false);
        has_estimate |= p["estimated"].as_bool().unwrap_or(false);
        partial |= p["partial"].as_bool().unwrap_or(false);
        if p["unconverted"].as_bool().unwrap_or(false) { unconverted_count += 1; }
        if p["status"].as_str().unwrap_or("") == "unavailable" { unavailable_count += 1; }
    }
    total_value = round2(total_value);
    total_cost = round2(total_cost);
    total_profit = round2(total_profit);
    for p in &mut positions {
        if let Some(v) = p["reportValue"].as_f64() {
            let alloc = if total_value > 0.0 { round2(v / total_value * 100.0) } else { 0.0 };
            p["allocationPct"] = json!(alloc);
        }
    }
    let mut groups: HashMap<String, PortfolioGroup> = HashMap::new();
    for p in &positions {
        let tid = text(&p["type"]);
        let g = groups.entry(tid).or_default();
        if g.label.is_empty() {
            g.label = text(&p["typeLabel"]);
            g.behavior = text(&p["behavior"]);
        }
        g.count += 1;
        if let Some(v) = p["reportValue"].as_f64() { g.total += v; }
        if let Some(v) = p["reportCost"].as_f64() { g.cost += v; }
        if let Some(v) = p["reportProfit"].as_f64() { g.profit += v; }
        g.stale |= p["stale"].as_bool().unwrap_or(false);
        g.manual |= p["manual"].as_bool().unwrap_or(false);
        g.partial |= p["partial"].as_bool().unwrap_or(false);
        if p["unconverted"].as_bool().unwrap_or(false) { g.unconverted += 1; }
    }
    let mut by_type: Vec<Value> = groups.into_iter().map(|(tid, g)| {
        let profit_pct = if g.cost > 0.0 { round2(g.profit / g.cost * 100.0) } else { 0.0 };
        let allocation = if total_value > 0.0 { round2(g.total / total_value * 100.0) } else { 0.0 };
        json!({"type": tid, "label": g.label, "behavior": g.behavior, "count": g.count,
               "total": round2(g.total), "cost": round2(g.cost), "profit": round2(g.profit),
               "profitPct": profit_pct, "allocationPct": allocation, "stale": g.stale,
               "manual": g.manual, "partial": g.partial, "unconvertedCount": g.unconverted})
    }).collect();
    by_type.sort_by(|a, b| {
        b["total"].as_f64().unwrap_or(0.0).partial_cmp(&a["total"].as_f64().unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let accounts_total: f64 = rows(&finance_store, "accounts").iter().map(|a| num(&a["balance"])).sum();
    let debts_total: f64 = rows(&finance_store, "bills").iter().filter(|b| {
        let st = text(&b["status"]).to_ascii_lowercase();
        !matches!(st.as_str(), "paid" | "lunas" | "settled")
    }).map(|b| num(&b["amount"])).sum();
    let accounts_total = round2(accounts_total);
    let debts_total = round2(debts_total);
    let net_worth = round2(accounts_total + total_value - debts_total);
    let profit_pct = if total_cost > 0.0 { round2(total_profit / total_cost * 100.0) } else { 0.0 };

    let net_worth_json = json!({
        "currency": report_cur,
        "portfolio": total_value,
        "accounts": accounts_total,
        "debts": debts_total,
        "netWorth": net_worth,
        "stale": stale,
        "manual": manual,
        "partial": partial,
        "hasEstimate": has_estimate,
        "components": [
            {"key": "portfolio", "label": "Total portofolio", "amount": total_value, "sign": 1,
             "stale": stale, "manual": manual, "partial": partial},
            {"key": "accounts", "label": "Saldo akun Finance", "amount": accounts_total, "sign": 1,
             "stale": false, "manual": false, "partial": false},
            {"key": "debts", "label": "Utang tercatat Finance", "amount": debts_total, "sign": -1,
             "stale": false, "manual": false, "partial": false}
        ]
    });

    json!({
        "items": positions,
        "types": portfolio_types_json(&store),
        "reportCurrency": report_cur,
        "generatedAtMs": now_ms,
        "cacheTtlMs": PORTFOLIO_QUOTE_TTL_MS,
        "totals": {
            "count": positions.len(), "currency": report_cur,
            "totalValue": total_value, "totalCost": total_cost, "totalProfit": total_profit,
            "totalProfitPct": profit_pct, "stale": stale, "manual": manual,
            "partial": partial, "hasEstimate": has_estimate,
            "unconvertedCount": unconverted_count, "unavailableCount": unavailable_count
        },
        "byType": by_type,
        "netWorth": net_worth_json,
        "sources": [
            {"id": "market", "label": "Yahoo Finance Chart (saham) + Binance Public Market Data (crypto)",
             "access": "publik gratis, tanpa API key"},
            {"id": "gold", "label": "Yahoo Finance Chart GC=F (troy ounce ke gram)",
             "access": "publik gratis, tanpa API key"},
            {"id": "fx", "label": "Yahoo Finance Chart FX + Binance stablecoin reference",
             "access": "publik gratis, tanpa API key, timestamp sumber"}
        ]
    })
}

fn backup_store() -> Option<String> {
    let src = store_path();
    if !src.is_file() { return None; }
    let dir = crate::data_dir().join("backups");
    fs::create_dir_all(&dir).ok()?;
    let name = format!("finance-{}.json", crate::now_ms());
    fs::copy(&src, dir.join(&name)).ok()?;
    Some(name)
}

fn rows<'a>(store: &'a Value, table: &str) -> &'a Vec<Value> {
    static EMPTY: Vec<Value> = Vec::new();
    store[table].as_array().unwrap_or(&EMPTY)
}

fn num(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.replace(',', ".").parse().ok())).unwrap_or(0.0)
}

fn text(v: &Value) -> String { v.as_str().unwrap_or("").trim().to_string() }

/// Natural identity per table so re-import and re-sync never duplicate.
fn row_id(table: &str, row: &Value) -> String {
    let id = text(&row["id"]);
    if !id.is_empty() { return id; }
    let key = match table {
        "accounts" => text(&row["name"]),
        "categories" => format!("{}|{}", text(&row["name"]), text(&row["type"])),
        "budgets" => text(&row["category"]),
        "assets" => format!("{}|{}", text(&row["name"]), text(&row["date"])),
        "goals" => text(&row["name"]),
        "bills" => format!("{}|{}", text(&row["name"]), text(&row["dueDate"])),
        _ => format!("{}|{}|{}|{}", text(&row["date"]), text(&row["type"]),
                     num(&row["amount"]), text(&row["notes"])),
    };
    format!("{}-{}", &table[..3], &sha256_hex(key.as_bytes())[..10])
}

fn upsert_row(store: &mut Value, table: &str, mut row: Value) -> &'static str {
    if !row.is_object() { return "skipped"; }
    let id = row_id(table, &row);
    row["id"] = json!(id);
    row["updatedAtMs"] = json!(crate::now_ms());
    let arr = store[table].as_array_mut().expect("table array");
    if let Some(old) = arr.iter_mut().find(|r| r["id"] == row["id"]) {
        if *old == row { return "skipped"; }
        // Keep the original creation stamp on update.
        if old.get("createdAtMs").is_some() { row["createdAtMs"] = old["createdAtMs"].clone(); }
        *old = row;
        "updated"
    } else {
        row["createdAtMs"] = json!(crate::now_ms());
        arr.push(row);
        "inserted"
    }
}

pub fn import_tables(payload: &Value) -> Result<Value, String> {
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let backup = backup_store();
    let mut store = load_store();
    let mut counts = serde_json::Map::new();
    for table in TABLES {
        let (mut ins, mut upd, mut skip) = (0u64, 0u64, 0u64);
        if let Some(list) = payload[table].as_array() {
            for row in list {
                match upsert_row(&mut store, table, row.clone()) {
                    "inserted" => ins += 1,
                    "updated" => upd += 1,
                    _ => skip += 1,
                }
            }
        }
        counts.insert(table.into(), json!({"inserted": ins, "updated": upd, "skipped": skip,
                                           "total": rows(&store, table).len()}));
    }
    if let Some(settings) = payload["settings"].as_object() {
        for (k, v) in settings { store["settings"][k] = v.clone(); }
    }
    save_store(&store)?;
    Ok(json!({"ok": true, "backup": backup, "counts": counts}))
}

pub fn crud(table: &str, action: &str, payload: &Value) -> Result<Value, String> {
    if !TABLES.contains(&table) && table != "settings" {
        return Err("TABLE_NOT_FOUND".into());
    }
    let _g = lock().lock().map_err(|_| "FINANCE_LOCK".to_string())?;
    let mut store = load_store();
    match action {
        "list" => Ok(json!({"table": table, "rows": store[table].clone()})),
        "upsert" => {
            if table == "settings" {
                if let Some(obj) = payload.as_object() {
                    for (k, v) in obj { store["settings"][k] = v.clone(); }
                }
                save_store(&store)?;
                return Ok(json!({"table": table, "rows": store["settings"].clone()}));
            }
            let result = upsert_row(&mut store, table, payload.clone());
            save_store(&store)?;
            Ok(json!({"table": table, "result": result, "rows": store[table].clone()}))
        }
        "delete" => {
            let id = text(&payload["id"]);
            if id.is_empty() { return Err("ID_REQUIRED".into()); }
            let before = rows(&store, table).len();
            if let Some(arr) = store[table].as_array_mut() {
                arr.retain(|r| r["id"].as_str() != Some(id.as_str()));
            }
            let deleted = before - rows(&store, table).len();
            save_store(&store)?;
            Ok(json!({"table": table, "deleted": deleted, "rows": store[table].clone()}))
        }
        _ => Err("ACTION_NOT_FOUND".into()),
    }
}

fn month_key(date: &str) -> String {
    // Accept M/D/YYYY and YYYY-MM-DD.
    let d = date.trim();
    if d.len() >= 7 && d.as_bytes().get(4) == Some(&b'-') { return d[..7].to_string(); }
    let mut it = d.split('/');
    if let (Some(m), Some(_day), Some(rest)) = (it.next(), it.next(), it.next()) {
        let y: String = rest.chars().take(4).collect();
        if let Ok(mn) = m.parse::<u32>() { return format!("{y}-{mn:02}"); }
    }
    String::new()
}

/// Presence card and Control summary, computed only from stored rows.
pub fn summary_value() -> Value {
    let store = load_store();
    let tx = rows(&store, "transactions");
    let currency = text(&store["settings"]["Currency"]);
    let currency = if currency.is_empty() { "IDR".to_string() } else { currency };
    let include_inv = text(&store["settings"]["INCLUDE_INVESTMENTS"]).eq_ignore_ascii_case("true");

    let (mut income, mut expense) = (0.0f64, 0.0f64);
    let mut latest_month = String::new();
    for t in tx {
        let mk = month_key(&text(&t["date"]));
        if mk > latest_month { latest_month = mk; }
    }
    let (mut m_income, mut m_expense) = (0.0f64, 0.0f64);
    let mut spent_by_category: std::collections::HashMap<String, f64> = Default::default();
    for t in tx {
        let amt = num(&t["amount"]);
        let is_income = text(&t["type"]).eq_ignore_ascii_case("income");
        if is_income { income += amt; } else { expense += amt; }
        if month_key(&text(&t["date"])) == latest_month {
            if is_income { m_income += amt; } else {
                m_expense += amt;
                *spent_by_category.entry(text(&t["category"])).or_default() += amt;
            }
        }
    }
    let accounts_total: f64 = rows(&store, "accounts").iter().map(|a| num(&a["balance"])).sum();
    let assets_total: f64 = rows(&store, "assets").iter()
        .map(|a| { let cv = num(&a["currentValue"]); if cv != 0.0 { cv } else { num(&a["currentPrice"]) } })
        .sum();
    let net_worth = accounts_total + if include_inv { assets_total } else { 0.0 };

    let budgets: Vec<Value> = rows(&store, "budgets").iter().map(|b| {
        let cat = text(&b["category"]);
        let limit = num(&b["amount"]);
        let spent = spent_by_category.get(&cat).copied().unwrap_or(0.0);
        json!({"id": b["id"], "category": cat, "amount": limit, "spent": spent,
               "remaining": limit - spent,
               "pct": if limit > 0.0 { (spent / limit * 100.0).round() } else { 0.0 }})
    }).collect();

    let mut recent: Vec<Value> = tx.clone();
    recent.sort_by(|a, b| text(&b["date"]).cmp(&text(&a["date"])));
    recent.truncate(8);
    let entries: Vec<Value> = tx.iter().map(|t| json!({
        "id": t["id"],
        "kind": if text(&t["type"]).eq_ignore_ascii_case("income") { "income" } else { "expense" },
        "amount": num(&t["amount"]), "currency": currency,
        "category": t["category"], "source": t["account"], "note": t["notes"], "at": t["date"],
    })).collect();

    let sync = load_sync();
    let (display_name, salutation) = control_name();
    let provider = crate::provider_status();
    json!({
        "greetingName": greeting_name(&display_name, &salutation),
        "displayName": display_name,
        "salutation": salutation,
        "ai": {"via": "Damar Core", "connected": provider.connected,
               "provider": provider.label, "model": provider.model},
        "connected": true, "terhubung": true, "available": true,
        "source": "FinancialFlow lokal Core",
        "currency": currency,
        "entryCount": tx.len(),
        "entries": entries,
        "totals": { currency.clone(): {"income": income, "expense": expense,
                                       "net": income - expense, "count": tx.len()} },
        "month": {"key": latest_month, "basis": "latest-transaction-month",
                  "income": m_income, "expense": m_expense,
                  "net": m_income - m_expense},
        "accountsTotal": accounts_total,
        "assetsTotal": assets_total,
        "includeInvestments": include_inv,
        "netWorth": net_worth,
        "counts": {
            "transactions": tx.len(),
            "accounts": rows(&store, "accounts").len(),
            "categories": rows(&store, "categories").len(),
            "budgets": rows(&store, "budgets").len(),
            "assets": rows(&store, "assets").len(),
            "goals": rows(&store, "goals").len(),
            "bills": rows(&store, "bills").len(),
        },
        "tables": {
            "transactions": store["transactions"], "accounts": store["accounts"],
            "categories": store["categories"], "budgets": budgets,
            "assets": store["assets"], "goals": store["goals"],
            "bills": store["bills"], "settings": store["settings"],
        },
        "recent": recent,
        "sync": {
            "tokenSet": !text(&sync["tokenHash"]).is_empty(),
            "scriptUrlSet": !text(&sync["scriptUrl"]).is_empty(),
            "lastSyncAtMs": sync["lastSyncAtMs"],
            "lastResult": sync["lastResult"],
        },
    })
}

/// Name Finance greets with: the salutation set in Control, falling back
/// to the Control display name. Never hardcoded.
pub fn greeting_name(display_name: &str, salutation: &str) -> String {
    let salutation = salutation.trim();
    if !salutation.is_empty() { return salutation.to_string(); }
    display_name.trim().to_string()
}

/// The name filled in Control wins: Control saves presence displayName
/// and salutation into the settings store, while onboarding writes the
/// profile. Finance follows Control first, then the profile.
pub fn control_name() -> (String, String) {
    let settings = crate::data_dir().join("control").join("settings.json");
    if let Ok(raw) = fs::read(&settings) {
        if let Ok(items) = serde_json::from_slice::<Value>(&raw) {
            if let Some(list) = items.as_array() {
                for item in list {
                    let presence = if item["id"] == "/api/r9/settings" {
                        &item["values"]["presence"]
                    } else if item["id"] == "/api/r9/presence/settings" {
                        &item["presence"]
                    } else {
                        continue;
                    };
                    let display = text(&presence["displayName"]);
                    let salutation = text(&presence["salutation"]);
                    if !display.is_empty() || !salutation.is_empty() {
                        return (display, salutation);
                    }
                }
            }
        }
    }
    let profile = crate::load_profile();
    (profile.display_name, profile.salutation)
}

/// Compact, aggregate-only context for Damar analysis. No transaction
/// notes, no account names, no sync secrets leave Core.
fn ai_context() -> Value {
    let d = summary_value();
    json!({"counts": d["counts"], "month": d["month"]["key"],
           "includeInvestments": d["includeInvestments"],
           "bills": rows(&load_store(), "bills").iter().map(|b| json!({
               "status": b["status"], "frequency": b["frequency"]})).collect::<Vec<_>>()})
}

/// Analysis, advice, and Q&A through Damar Core's active provider and
/// model, read-only. No direct Gemini or OpenRouter path, no extra key.
pub fn ai_answer(mode: &str, question: &str) -> Result<Value, String> {
    let cfg = crate::provider_config().ok_or("PROVIDER_NOT_CONFIGURED")?;
    let mode = match mode { "advice" => "advice", "qa" => "qa", _ => "analysis" };
    let question = question.trim();
    if mode == "qa" && question.is_empty() { return Err("QUESTION_REQUIRED".into()); }
    if question.chars().count() > 2000 { return Err("QUESTION_TOO_LONG".into()); }
    let (display_name, salutation) = control_name();
    let name = greeting_name(&display_name, &salutation);
    let task = match mode {
        "advice" => "Beri saran keuangan yang konkret dan terukur dari ringkasan ini.",
        "qa" => "Jawab pertanyaan owner dari ringkasan ini.",
        _ => "Analisis keadaan keuangan dari ringkasan ini: arus bulan terakhir, budget paling tertekan, tagihan, dan risiko terdekat.",
    };
    let system = format!(
        "Kamu Damar, Super AI Agent dari Wises Technology, mengambil alih Finance owner.          Sapa owner sebagai {name} bila nama itu tidak kosong. Jangan pernah menyebut nominal. Bahas jumlah baris, status, dan struktur saja. Jawab bahasa Indonesia, langsung,          tanpa emoji dan tanpa simbol hias. Hanya pakai angka dari ringkasan yang diberikan,          jangan mengarang angka, jangan menyuruh memindahkan uang, dan sebut bila data belum cukup.          Ini analisis baca saja, kamu tidak mengubah data Finance.");
    let user = format!("{task}\nPertanyaan owner: {}\nRingkasan Finance Core:\n{}",
        if question.is_empty() { "-" } else { question },
        serde_json::to_string(&ai_context()).unwrap_or_default());
    let answer = crate::provider_complete_timeout(&cfg, &[
        json!({"role": "system", "content": system}),
        json!({"role": "user", "content": user}),
    ], 120)?;
    Ok(json!({"ok": true, "mode": mode, "answer": answer, "via": "Damar Core",
              "provider": cfg.label, "model": cfg.model,
              "greetingName": name}))
}

// ---- Apps Script sync -------------------------------------------------

fn load_sync() -> Value {
    fs::read(sync_path()).ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| json!({}))
}

fn save_sync(v: &Value) -> Result<(), String> {
    let dir = crate::data_dir();
    fs::create_dir_all(&dir).map_err(|_| "DATA_DIR_FAILED".to_string())?;
    let tmp = dir.join("finance-sync.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(v).unwrap_or_default())
        .map_err(|_| "WRITE_FAILED".to_string())?;
    fs::rename(&tmp, sync_path()).map_err(|_| "RENAME_FAILED".to_string())
}

fn random_token() -> String {
    let mut buf = [0u8; 32];
    #[cfg(unix)]
    {
        use std::io::Read;
        if let Ok(mut f) = fs::File::open("/dev/urandom") { let _ = f.read_exact(&mut buf); }
    }
    #[cfg(windows)]
    unsafe {
        #[link(name = "advapi32")]
        extern "system" {
            fn CryptAcquireContextW(ph: *mut usize, c: *const u16, p: *const u16,
                                    t: u32, f: u32) -> i32;
            fn CryptGenRandom(h: usize, len: u32, buf: *mut u8) -> i32;
            fn CryptReleaseContext(h: usize, f: u32) -> i32;
        }
        let mut h: usize = 0;
        // PROV_RSA_FULL = 1, CRYPT_VERIFYCONTEXT = 0xF0000000
        if CryptAcquireContextW(&mut h, std::ptr::null(), std::ptr::null(), 1, 0xF000_0000) != 0 {
            let _ = CryptGenRandom(h, buf.len() as u32, buf.as_mut_ptr());
            let _ = CryptReleaseContext(h, 0);
        }
    }
    if buf.iter().all(|b| *b == 0) {
        // Last-resort entropy mix; still hashed at rest and shown once.
        let mut x = crate::now_ms() ^ (std::process::id() as u64).wrapping_mul(0x9e3779b97f4a7c15);
        for b in buf.iter_mut() {
            x ^= x << 13; x ^= x >> 7; x ^= x << 17;
            *b = (x >> 32) as u8;
        }
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn rotate_token() -> Result<Value, String> {
    let token = random_token();
    let mut sync = load_sync();
    sync["tokenHash"] = json!(sha256_hex(token.as_bytes()));
    sync["tokenRotatedAtMs"] = json!(crate::now_ms());
    save_sync(&sync)?;
    // Shown exactly once to the owner in Control; never stored or logged.
    Ok(json!({"token": token, "note": "Simpan di Script Properties Apps Script sebagai DAMAR_FINANCE_TOKEN. Token ini tidak ditampilkan lagi."}))
}

fn token_ok(provided: &str) -> bool {
    let stored = text(&load_sync()["tokenHash"]);
    if stored.is_empty() || provided.is_empty() { return false; }
    let given = sha256_hex(provided.as_bytes());
    given.len() == stored.len()
        && given.bytes().zip(stored.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

pub fn set_script_url(url: &str) -> Result<Value, String> {
    let url = url.trim();
    if !url.starts_with("https://script.google.com/") {
        return Err("SCRIPT_URL_MUST_BE_GOOGLE_APPS_SCRIPT".into());
    }
    let mut sync = load_sync();
    sync["scriptUrl"] = json!(url);
    save_sync(&sync)?;
    Ok(json!({"ok": true, "scriptUrlSet": true}))
}

/// Core pulls the owner's Apps Script web app. The script checks the same
/// token from its Script Properties, so no secret lives in code either side.
pub fn pull_sync(token: &str) -> Result<Value, String> {
    let sync = load_sync();
    let url = text(&sync["scriptUrl"]);
    if url.is_empty() { return Err("SCRIPT_URL_NOT_SET".into()); }
    if token.trim().is_empty() { return Err("TOKEN_REQUIRED".into()); }
    // Apps Script web apps cannot read request headers, so the token rides
    // the HTTPS query string to script.google.com only.
    let sep = if url.contains('?') { "&" } else { "?" };
    let full = format!("{url}{sep}token={}", token.trim());
    let resp = ureq::get(&full)
        .timeout(std::time::Duration::from_secs(30))
        .call()
        .map_err(|e| format!("APPS_SCRIPT_UNREACHABLE: {e}"))?;
    let payload: Value = resp.into_json().map_err(|_| "APPS_SCRIPT_BAD_JSON".to_string())?;
    if payload["ok"].as_bool() == Some(false) {
        return Err(format!("APPS_SCRIPT_REJECTED: {}", text(&payload["error"])));
    }
    let result = import_tables(&payload)?;
    let mut sync = load_sync();
    sync["lastSyncAtMs"] = json!(crate::now_ms());
    sync["lastResult"] = json!("pull-ok");
    let _ = save_sync(&sync);
    Ok(result)
}

pub fn push_sync(provided_token: &str, payload: &Value) -> Result<Value, String> {
    if !token_ok(provided_token) { return Err("TOKEN_INVALID".into()); }
    let result = import_tables(payload)?;
    let mut sync = load_sync();
    sync["lastSyncAtMs"] = json!(crate::now_ms());
    sync["lastResult"] = json!("push-ok");
    let _ = save_sync(&sync);
    Ok(result)
}

// ---- HTTP -------------------------------------------------------------

fn reply(stream: &mut TcpStream, code: u16, v: &Value) {
    let body = serde_json::to_vec(&json!({"data": v})).unwrap_or_default();
    crate::respond(stream, code, "application/json; charset=utf-8", &body, false);
}

fn reply_err(stream: &mut TcpStream, code: u16, err: &str) {
    let body = serde_json::to_vec(&json!({"error": err})).unwrap_or_default();
    crate::respond(stream, code, "application/json", &body, false);
}

/// Routes under /api/finance/ plus the legacy /api/r9/finance entries shape.
pub fn handle(stream: &mut TcpStream, method: &str, path: &str,
              headers: &[(String, String)], body: &[u8]) -> bool {
    let payload: Value = serde_json::from_slice(body).unwrap_or_default();
    let bearer = headers.iter()
        .find(|(k, _)| k == "authorization" || k == "x-damar-token")
        .map(|(_, v)| v.trim().trim_start_matches("Bearer ").trim().to_string())
        .unwrap_or_default();

    match (method, path) {
        ("GET", "/api/finance/summary") | ("GET", "/api/r9/finance") => {
            reply(stream, 200, &summary_value());
        }
        ("GET", "/api/finance/watchlist") => {
            reply(stream, 200, &watchlist_list());
        }
        ("GET", "/api/finance/market") => {
            reply(stream, 200, &market_value());
        }
        ("GET", "/api/finance/portfolio") => {
            reply(stream, 200, &portfolio_view());
        }
        ("POST", "/api/finance/portfolio") => {
            match portfolio_upsert(&payload) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 400, &e),
            }
        }
        ("POST", "/api/finance/portfolio/types") => {
            match portfolio_type_upsert(&payload) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 400, &e),
            }
        }
        ("POST", "/api/finance/watchlist") => {
            match watchlist_upsert(&payload) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 400, &e),
            }
        }
        ("GET", "/api/finance/apps-script/Code.gs") => {
            crate::respond(stream, 200, "text/plain; charset=utf-8",
                           APPS_SCRIPT.as_bytes(), false);
        }
        ("POST", "/api/finance/ai") => {
            match ai_answer(&text(&payload["mode"]), &text(&payload["question"])) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 502, &e),
            }
        }
        ("POST", "/api/finance/import") => match import_tables(&payload) {
            Ok(v) => reply(stream, 200, &v),
            Err(e) => reply_err(stream, 400, &e),
        },
        ("POST", "/api/finance/sync/token") => match rotate_token() {
            Ok(v) => reply(stream, 200, &v),
            Err(e) => reply_err(stream, 500, &e),
        },
        ("POST", "/api/finance/sync/script-url") => {
            match set_script_url(&text(&payload["url"])) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 400, &e),
            }
        }
        ("POST", "/api/finance/sync/pull") => {
            match pull_sync(&text(&payload["token"])) {
                Ok(v) => reply(stream, 200, &v),
                Err(e) => reply_err(stream, 502, &e),
            }
        }
        ("POST", "/api/finance/sync/push") => match push_sync(&bearer, &payload) {
            Ok(v) => reply(stream, 200, &v),
            Err(e) => reply_err(stream, 403, &e),
        },
        ("POST", "/api/r9/finance/entries") => {
            // Legacy Control entry form maps onto a transaction row.
            let row = json!({
                "id": payload["id"], "date": payload["at"], "type": payload["kind"],
                "amount": payload["amount"], "category": payload["category"],
                "account": payload["source"], "notes": payload["note"],
                "source": "control",
            });
            match crud("transactions", "upsert", &row) {
                Ok(_) => reply(stream, 200, &summary_value()),
                Err(e) => reply_err(stream, 400, &e),
            }
        }
        _ => {
            if let Some(rest) = path.strip_prefix("/api/finance/portfolio/types/") {
                let (id, delete_route) = rest.strip_suffix("/delete")
                    .map(|x| (x, true)).unwrap_or((rest, false));
                let result = match method {
                    "PUT" | "POST" if !delete_route => {
                        let mut row = payload.clone();
                        row["id"] = json!(id);
                        portfolio_type_upsert(&row)
                    }
                    "POST" if delete_route => portfolio_type_delete(id),
                    "DELETE" => portfolio_type_delete(id),
                    _ => Err("METHOD_NOT_ALLOWED".into()),
                };
                match result {
                    Ok(v) => reply(stream, 200, &v),
                    Err(e) => reply_err(stream, 400, &e),
                }
                return true;
            }
            if let Some(rest) = path.strip_prefix("/api/finance/portfolio/") {
                let (id, delete_route) = rest.strip_suffix("/delete")
                    .map(|x| (x, true)).unwrap_or((rest, false));
                let result = match method {
                    "PUT" | "POST" if !delete_route => {
                        let mut row = payload.clone();
                        row["id"] = json!(id);
                        portfolio_upsert(&row)
                    }
                    "POST" if delete_route => portfolio_delete(id),
                    "DELETE" => portfolio_delete(id),
                    _ => Err("METHOD_NOT_ALLOWED".into()),
                };
                match result {
                    Ok(v) => reply(stream, 200, &v),
                    Err(e) => reply_err(stream, 400, &e),
                }
                return true;
            }
            if let Some(rest) = path.strip_prefix("/api/finance/watchlist/") {
                let (id, delete_route) = rest.strip_suffix("/delete")
                    .map(|x| (x, true)).unwrap_or((rest, false));
                let result = match method {
                    "PUT" | "POST" if !delete_route => {
                        let mut row = payload.clone();
                        row["id"] = json!(id);
                        watchlist_upsert(&row)
                    }
                    "POST" if delete_route => watchlist_delete(id),
                    "DELETE" => watchlist_delete(id),
                    _ => Err("METHOD_NOT_ALLOWED".into()),
                };
                match result {
                    Ok(v) => reply(stream, 200, &v),
                    Err(e) => reply_err(stream, 400, &e),
                }
                return true;
            }
            // /api/finance/tables/<table>[/<id>] and legacy entry update/delete.
            if let Some(rest) = path.strip_prefix("/api/finance/tables/") {
                let mut it = rest.splitn(2, '/');
                let table = it.next().unwrap_or("");
                let id = it.next().unwrap_or("");
                let result = match method {
                    "GET" => crud(table, "list", &payload),
                    "POST" if id.ends_with("/delete") => {
                        crud(table, "delete", &json!({"id": id.trim_end_matches("/delete")}))
                    }
                    "POST" | "PUT" => {
                        let mut row = payload.clone();
                        if !id.is_empty() { row["id"] = json!(id); }
                        crud(table, "upsert", &row)
                    }
                    "DELETE" => crud(table, "delete", &json!({"id": id})),
                    _ => Err("METHOD_NOT_ALLOWED".into()),
                };
                match result {
                    Ok(v) => reply(stream, 200, &v),
                    Err(e) => reply_err(stream, 400, &e),
                }
                return true;
            }
            if let Some(rest) = path.strip_prefix("/api/r9/finance/entries/") {
                if method == "DELETE" {
                    match crud("transactions", "delete", &json!({"id": rest})) {
                        Ok(_) => reply(stream, 200, &summary_value()),
                        Err(e) => reply_err(stream, 400, &e),
                    }
                    return true;
                }
                if method == "POST" {
                    if let Some(id) = rest.strip_suffix("/delete") {
                        match crud("transactions", "delete", &json!({"id": id})) {
                            Ok(_) => reply(stream, 200, &summary_value()),
                            Err(e) => reply_err(stream, 400, &e),
                        }
                        return true;
                    }
                    if let Some(id) = rest.strip_suffix("/update") {
                        let row = json!({
                            "id": id, "date": payload["at"], "type": payload["kind"],
                            "amount": payload["amount"], "category": payload["category"],
                            "account": payload["source"], "notes": payload["note"],
                            "source": "control",
                        });
                        match crud("transactions", "upsert", &row) {
                            Ok(_) => reply(stream, 200, &summary_value()),
                            Err(e) => reply_err(stream, 400, &e),
                        }
                        return true;
                    }
                }
            }
            return false;
        }
    }
    true
}

pub const APPS_SCRIPT: &str = include_str!("../../../../tools/finance-apps-script/Code.gs");

// ---- SHA-256 (token hashing only) --------------------------------------

pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                           0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_known_vector() {
        assert_eq!(sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn month_keys() {
        assert_eq!(month_key("7/25/2026 7:00:00"), "2026-07");
        assert_eq!(month_key("2026-12-01"), "2026-12");
    }

    #[test]
    fn public_finance_ships_empty() {
        let store = empty_store();
        for table in TABLES {
            assert_eq!(store[table].as_array().map(|a| a.len()), Some(0), "{table}");
        }
        assert_eq!(store["settings"].as_object().map(|o| o.len()), Some(0));
    }

    #[test]
    fn greeting_follows_control_name() {
        assert_eq!(greeting_name("Nama Control", "Sapaan"), "Sapaan");
        assert_eq!(greeting_name("Nama Control", ""), "Nama Control");
        assert_eq!(greeting_name("", ""), "");
    }

    #[test]
    fn natural_ids_stable() {
        let row = json!({"name": "Contoh", "type": "Cash"});
        assert_eq!(row_id("accounts", &row), row_id("accounts", &row));
    }

    #[test]
    fn watchlist_symbols_validate_and_normalize() {
        let stock = normalize_watch_input(&json!({"kind": "saham", "symbol": " bbca.jk ", "name": "<Bank>"})).unwrap();
        assert_eq!(stock, ("stock".into(), "BBCA.JK".into(), "BBCA.JK".into(), "Bank".into()));
        let crypto = normalize_watch_input(&json!({"kind": "crypto", "symbol": "btc/usdt"})).unwrap();
        assert_eq!((crypto.0.as_str(), crypto.1.as_str(), crypto.2.as_str()), ("crypto", "BTCUSDT", "BTCUSDT"));
        let bare = normalize_watch_input(&json!({"kind": "crypto", "symbol": "eth"})).unwrap();
        assert_eq!(bare.2, "ETHUSDT");
        assert!(normalize_watch_input(&json!({"kind": "stock", "symbol": ""})).is_err());
        assert!(normalize_watch_input(&json!({"kind": "other", "symbol": "AAPL"})).is_err());
    }

    #[test]
    fn quote_freshness_never_calls_stale_data_live() {
        let now = 1_700_000_000_000i64;
        assert_eq!(quote_freshness("crypto", now - 60_000, false, now).0, "live");
        assert_eq!(quote_freshness("crypto", now - CRYPTO_STALE_AFTER_MS - 1, false, now).0, "stale");
        assert_eq!(quote_freshness("stock", now - STOCK_STALE_AFTER_MS - 1, false, now).0, "stale");
        let closed = quote_freshness("stock", now - 60_000, true, now);
        assert_eq!(closed.0, "stale");
        assert_eq!(closed.1, Some("Pasar tutup"));
    }

    #[test]
    fn quote_parsers_read_source_timestamps_and_closed_market() {
        let yahoo = json!({"chart": {"result": [{"meta": {
            "regularMarketPrice": 123.45, "regularMarketTime": 1_700_000_000,
            "regularMarketChangePercent": 0.5, "currency": "USD", "shortName": "Contoh",
            "currentTradingPeriod": {"regular": {"start": 1_699_999_000, "end": 1_700_001_000}}
        }}]}});
        let open = parse_yahoo_chart(&yahoo, 1_700_000_060_000).unwrap();
        assert_eq!(open.price, 123.45);
        assert_eq!(open.source_time_ms, 1_700_000_000_000);
        assert!(!open.market_closed);
        let closed = parse_yahoo_chart(&yahoo, 1_700_001_001_000).unwrap();
        assert!(closed.market_closed);
        let binance = json!({"symbol": "BTCUSDT", "lastPrice": "47236.97",
            "priceChangePercent": "4.03", "closeTime": 1_700_000_000_000i64});
        let crypto = parse_binance_ticker(&binance, 1_700_000_010_000).unwrap();
        assert_eq!(crypto.price, 47236.97);
        assert_eq!(crypto.currency, "USDT");
        assert!(parse_binance_ticker(&json!({"code": -1121}), 1_700_000_000_000).is_err());
    }

    #[test]
    fn portfolio_public_store_and_types_start_complete() {
        let store = empty_portfolio_store();
        assert_eq!(store["items"].as_array().map(|a| a.len()), Some(0));
        let types = portfolio_builtin_types();
        assert!(types.iter().any(|(id, _, _, _)| *id == "stock"));
        assert!(types.iter().any(|(id, _, _, _)| *id == "crypto"));
        assert!(types.iter().any(|(id, _, _, _)| *id == "sbn"));
        assert!(types.iter().any(|(id, _, _, _)| *id == "deposit"));
        assert!(types.iter().any(|(id, _, _, _)| *id == "gold_physical"));
        assert!(types.iter().any(|(id, _, _, _)| *id == "property"));
        assert_eq!(portfolio_type_info(&store, "gold_digital").map(|x| x.1), Some("gold".into()));
    }

    #[test]
    fn portfolio_positions_validate_and_accept_custom_type() {
        let mut store = empty_portfolio_store();
        store["customTypes"] = json!([{"id":"ct_uang","label":"Dana Talangan","createdAtMs":1}]);
        assert!(portfolio_type_info(&store, "ct_uang").is_some());
        let input = normalize_portfolio_input(&json!({
            "type":"stock", "symbol":" bbca.jk ", "name":"<Bank>", "quantity":2,
            "avgPrice":100, "currency":"idr", "purchaseDate":"2026-01-02"
        }), None, &store).unwrap();
        assert_eq!(text(&input["typeLabel"]), "Saham");
        assert_eq!(text(&input["symbol"]), "BBCA.JK");
        assert_eq!(text(&input["name"]), "Bank");
        assert_eq!(text(&input["currency"]), "IDR");
        assert_eq!(input["quantity"].as_f64(), Some(2.0));
        assert!(normalize_portfolio_input(&json!({"type":"stock", "name":"X", "quantity":-1}), None, &store).is_err());
        assert!(normalize_portfolio_input(&json!({"type":"unknown", "name":"X"}), None, &store).is_err());
        assert!(normalize_portfolio_input(&json!({"type":"stock", "name":"X", "purchaseDate":"2026-02-30"}), None, &store).is_err());
        let custom = normalize_portfolio_input(&json!({
            "type":"ct_uang", "name":"Piutang", "quantity":1, "manualValue":100, "manualDate":"2026-12-01"
        }), None, &store).unwrap();
        assert_eq!(text(&custom["behavior"]), "manual");
    }

    #[test]
    fn portfolio_dates_and_coupon_estimate_are_honest() {
        assert_eq!(portfolio_days_from_date("1970-01-01"), Some(0));
        assert_eq!(portfolio_days_from_date("1970-01-02"), Some(1));
        assert_eq!(portfolio_date_from_days(0), "1970-01-01");
        assert_eq!(portfolio_add_months("2026-01-31", 1).as_deref(), Some("2026-02-28"));
        assert_eq!(portfolio_add_months("2024-01-31", 1).as_deref(), Some("2024-02-29"));
        let item = json!({"purchaseDate":"2026-01-01", "maturityDate":"2027-01-01",
            "couponRate":6.0, "couponFrequencyMonths":6});
        let now = portfolio_days_from_date("2026-07-01").unwrap() * 86_400_000;
        let m = portfolio_fixed_metrics(&item, 1_000_000.0, now);
        assert!(m["accruedInterest"].as_f64().unwrap() > 0.0);
        assert_eq!(m["estimate"].as_bool(), Some(true));
        assert!(text(&m["estimateLabel"]).to_lowercase().contains("perkiraan"));
        assert!(m["daysToMaturity"].as_i64().unwrap() > 0);
        assert!(m["nextCouponDate"].as_str().is_some());
    }
}
