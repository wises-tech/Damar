'use strict';
/* P1 route streaming probe (no execution, no tools): characterizes how the
 * bench route delivers streamed completions. Env: DAMAR_BENCH_BASE_URL /
 * DAMAR_BENCH_API_KEY / DAMAR_BENCH_MODEL. Args: --mode small|plan --goal <file>
 * Prints ONE JSON line: header/first-chunk timing + per-chunk arrival trace. */
const fs = require('node:fs');
const BASE = process.env.DAMAR_BENCH_BASE_URL, KEY = process.env.DAMAR_BENCH_API_KEY || '', MODEL = process.env.DAMAR_BENCH_MODEL;
if (!BASE || !MODEL) { console.error('env required'); process.exit(2); }
const args = {}; for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const MODE = args.mode || 'small';

async function run(messages, maxTokens) {
  const body = JSON.stringify({ model: MODEL, max_tokens: maxTokens, messages, stream: true });
  const t0 = Date.now();
  const res = await fetch(BASE.replace(/\/$/, '') + '/chat/completions', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY, 'user-agent': 'Mozilla/5.0' }, body,
    signal: AbortSignal.timeout(300000) });
  const tHeaders = Date.now() - t0;
  const ctype = res.headers.get('content-type') || '';
  const out = { mode: MODE, status: res.status, ctype, tHeadersMs: tHeaders, tFirstChunkMs: null, chunks: [], totalMs: null, bytes: 0, contentChars: 0, usage: null };
  if (res.status !== 200) { out.error = (await res.text()).slice(0, 200); out.totalMs = Date.now() - t0; return out; }
  if (!ctype.includes('text/event-stream') || !res.body) {
    const text = await res.text(); out.totalMs = Date.now() - t0; out.bytes = text.length; out.nonStreamed = true; return out;
  }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let sseBuf = '', content = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const t = Date.now() - t0;
    if (out.tFirstChunkMs === null) out.tFirstChunkMs = t;
    out.chunks.push({ t, b: value.byteLength });
    out.bytes += value.byteLength;
    sseBuf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = sseBuf.indexOf('\n')) >= 0) {
      const line = sseBuf.slice(0, nl).trim(); sseBuf = sseBuf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try { const j = JSON.parse(data); const d = j.choices?.[0]?.delta?.content || ''; content += d; if (j.usage) out.usage = j.usage; } catch {}
    }
  }
  out.totalMs = Date.now() - t0;
  out.contentChars = content.length;
  // flood metric: share of bytes arriving in the last 10% of the stream window
  const winStart = out.tFirstChunkMs || 0, winEnd = out.totalMs, cut = winStart + 0.9 * (winEnd - winStart);
  const lateBytes = out.chunks.filter(c => c.t >= cut).reduce((a, c) => a + c.b, 0);
  out.lateByteShare = out.bytes ? +(lateBytes / out.bytes).toFixed(3) : 0;
  out.chunkCount = out.chunks.length;
  return out;
}

(async () => {
  let messages, maxTokens = 3000;
  if (MODE === 'small') {
    messages = [{ role: 'user', content: 'Reply with ONLY the numbers 1 to 100 separated by commas. No other text.' }];
    maxTokens = 500;
  } else {
    const planSystem = [
      'You are a PLANNER. You do NOT execute anything. Reply with ONLY a JSON object {"steps":[...]} - no prose, no markdown fences. Keep the program COMPACT using these macro steps:',
      '- {"goto": "F2"} - move the cell cursor to that cell (executor expands to keyboard navigation from A1).',
      '- {"type": "..."} - type text/formula into the current cell and commit with Enter.',
      '- {"key": ["ctrl", "c"]} - one hotkey on the spreadsheet window.',
      '- {"fillDown": {"from": "F2", "to": "F41"}} - copy the "from" cell and fill it down to the "to" cell (same column).',
      '- {"uia": {"title": "Save As", "action": "setvalue", "name": "File name", "value": "..."}} or {"uia": {"title": "Save As", "action": "invoke", "name": "Save"}} - operate a dialog field/button by name via UI Automation.',
      '- {"sleepMs": 800}',
      '- {"expectFile": "C:\\path\\file.xlsx"} - checkpoint: this file must exist by now.',
      'Facts: the sheet starts focused at A1. Typing a formula and pressing Enter commits it. Ctrl+Shift+S opens Save As. If a format dialog appears after Save As, pressing Enter keeps the xlsx format. Plan the WHOLE task end to end, then a final expectFile for each required output.',
    ].join('\n');
    const goal = fs.readFileSync(args.goal, 'utf8');
    messages = [{ role: 'system', content: planSystem }, { role: 'user', content: goal }];
  }
  const r = await run(messages, maxTokens);
  console.log(JSON.stringify(r));
})().catch(e => { console.error('FATAL', String(e)); process.exit(1); });
