'use strict';
// G6 sabotage check: each mutant removes one protection in an isolated scratch copy; the named tests must FAIL.
// The candidate tree is never modified. Usage: node scripts/safety-mutations.cjs <out.json>
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const preflight = process.argv.includes('--preflight');
const work = preflight ? root : `D:/Damar/R9_WORK/r7r3-scratch/claude-mutants-${stamp}`;
const node = path.join(root, 'inherited-v53/node.exe');
if (!preflight) {
fs.mkdirSync(work);
for (const d of ['src', 'tests', 'scripts', 'prototype-w5-cli', 'core-snapshot', 'python-vendor']) fs.cpSync(path.join(root, d), path.join(work, d), { recursive: true });
fs.mkdirSync(path.join(work, 'inherited-v53'));
for (const f of fs.readdirSync(path.join(root, 'inherited-v53'))) fs.cpSync(path.join(root, 'inherited-v53', f), path.join(work, 'inherited-v53', f), { recursive: true });
}
const unit = files => ['--test', ...files.map(f => path.join(work, 'tests', f))];
let provN = 0; const liveProv = () => [path.join(work, 'tests/core-provider-config.cjs'), path.join(work, 'prov-' + (++provN) + '.jsonl')];
let liveN = 0; const live = () => [path.join(work, 'tests/core-pandawa-usage.cjs'), path.join(work, 'live-' + (++liveN) + '.jsonl')];
const mutants = [
  ['M01 tools projection cap removed', 'src/cli/core-catalog.cjs', 'safeTools.slice(0,64)', 'safeTools.slice(0)', unit(['core-catalog.test.cjs'])],
  ['M02 tools field allowlist removed', 'src/cli/core-catalog.cjs', 'return {id:row.id,pluginId:row.pluginId??null};', 'return {...row};', unit(['core-catalog.test.cjs'])],
  ['M03 Core read route allowlist removed', 'src/cli/core-read-client.cjs', "if(!routes.has(route)||method!=='GET'||body!==undefined)", 'if(false)', unit(['core-read-client.test.cjs'])],
  ['M04 Owner confirmation bypassed', 'src/cli/commands.cjs', "if(role==='owner'&&!await confirmOwner(", 'if(false&&!await confirmOwner(', unit(['commands.test.cjs', 'service.test.cjs', 'w5-approval.test.cjs', 'core-read-client.test.cjs'])],
  ['M05 execute without live grant', 'src/cli/commands.cjs', "if(!grant||grant.expiresAt<=Date.now())throw Error('LIVE_SESSION_APPROVAL_REQUIRED');", "if(!grant)return this.client.mutate(action,body,{role,signal});", unit(['commands.test.cjs', 'service.test.cjs', 'w5-approval.test.cjs', 'core-read-client.test.cjs'])],
  ['M06 held-repeat Esc treated as deliberate', 'src/cli/interrupt.cjs', 'if (!repeat && at - this.first', 'if (at - this.first', unit(['interrupt.test.cjs'])],
  ['M07 stale generation callback poisons current op', 'src/cli/interrupt.cjs', 'Promise.resolve(this.dispatch(operation)).catch(() => { if (this.operation === operation) this.unknown(operation.id); });', 'Promise.resolve(this.dispatch(operation)).catch(() => { this.unknown(); });', unit(['interrupt.test.cjs'])],
  ['M08 duplicate usage receipt double-counted', 'src/cli/usage.cjs', "if(previous){if(previous.input!==input||previous.output!==output)throw Error('CONFLICTING_USAGE_RECEIPT');return false;}", '', unit(['usage.test.cjs'])],
  ['M09 unknown usage reported complete', 'src/cli/usage.cjs', 'complete:this.pending.size===0', 'complete:true', unit(['usage.test.cjs'])],
  ['M10 host console allowlist removed', 'src/core-host/core-host.cjs', '(!READ_ROUTES.includes(url.pathname) && !pathMounts.length) || (url.search && !(patternMount && patternMount.query))', '(false)', [path.join(work, 'tests/core-host-http.cjs')]],
  ['M11 Pandawa run Owner gate removed', 'src/core-host/r9-routes.cjs', "if (req.method !== 'POST') return json(404, { success: false, error: 'NOT_FOUND' });\n      if (who !== 'owner') return json(403", "if (req.method !== 'POST') return json(404, { success: false, error: 'NOT_FOUND' });\n      if (false) return json(403", live()],
  ['M12 requestId dedup removed (replay creates second run)', 'src/core-host/r9-routes.cjs', 'if (byRequest.has(requestId)) {', 'if (false) {', live()],
  ['M13 restart replays instead of OUTCOME_UNKNOWN', 'src/core-host/r9-routes.cjs', "for (const [id, r] of runs) if (!TERMINAL.has(r.state)) record(id, { state: 'OUTCOME_UNKNOWN', reason: 'HOST_RESTARTED_DURING_RUN' });", '', live()],
  ['M14 unknown provider silently aliased to another connection', 'src/core-host/provider-registry.cjs', "const get = id => { const e = entries.get(id); if (!e) fail('UNKNOWN_PROVIDER', 400); return e; };", "const get = id => entries.get(id) || [...entries.values()][0];", liveProv()],
  ['M15 egress guard disabled', 'src/core-host/core-host.cjs', "if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !(allow.includes(host) && Number(o.port) === 443)) {", 'if (false) {', unit(['core-host-guard.test.cjs'])],
  ['M16 CLI dispatch without durable hold', 'src/cli/subagents.cjs', "try { fs.writeFileSync(fd, JSON.stringify({ schema: 1, requestId, worker: p.worker, digest: crypto.createHash('sha256').update(p.task).digest('hex'), createdAt: Date.now() })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }", 'fs.closeSync(fd); fs.rmSync(file);', unit(['subagents.test.cjs'])],
  ['M17 context projection leaks host name', 'src/cli/core-catalog.cjs', "return {provider:safeLabel(d.ai.platform)", "return {host:d.system?.host,provider:safeLabel(d.ai.platform)", unit(['core-catalog.test.cjs'])],
  ['M18 subagent readback accepts unknown states', 'src/cli/subagents.cjs', '|| !STATES.has(r.state))', ')', unit(['subagents.test.cjs'])],
  ['M19 live provider dispatch gate removed at admission', 'src/core-host/r9-routes.cjs', "if (!registry.active().executable) return { status: 409", "if (false) return { status: 409", liveProv()],
  ['M20 provider URL policy not enforced', 'src/core-host/provider-registry.cjs', "if (baseUrl !== undefined && (typeof baseUrl !== 'string' || !BASE_URL.test(baseUrl)))", "if (baseUrl !== undefined && typeof baseUrl !== 'string')", liveProv()],
  ['M21 API key disclosed in provider view', 'src/core-host/provider-registry.cjs', 'hasKey: hasAnyKey(e.id)', 'hasKey: anyKey(e.id) || false', liveProv()],
  ['M22 profile accepts hostile provider/model', 'src/cli/ui-settings.cjs', "||'provider' in value&&(!PROVIDER.test(value.provider)||!MODEL.test(value.model))", '', unit(['ui-settings.test.cjs'])],
  ['M23 mouse can activate items under Owner modal', 'src/cli/w5-input.cjs', "event.kind==='mouse_down'&&this.pick&&!this.approval&&event.button!=='right'", "event.kind==='mouse_down'&&this.pick&&event.button!=='right'", unit(['w5-renderer-lifecycle.test.cjs', 'discovery.test.cjs'])],
  ["M24 Settings Cancel applies the drafted change", "src/cli/settings-center.cjs", "cancel() { const dirty = this.dirty().any; this.secret = '';", "cancel() { this.apply(); const dirty = this.dirty().any; this.secret = '';", unit(['settings-center.test.cjs'])],
  // Session history (cli-sessions.cjs and its joins): each mutant removes one protection.
  ['M25 concurrent attach allowed', 'src/core-host/cli-sessions.cjs', "if (l && l.client !== client) throw fail(409, 'SESSION_ATTACHED_ELSEWHERE');", '', unit(['cli-sessions.test.cjs'])],
  ['M26 events accepted without the attach lease', 'src/core-host/cli-sessions.cjs', "const l = leaseOf(id); if (!l || l.client !== client) throw fail(409, 'SESSION_NOT_ATTACHED');", 'const l = leaseOf(id) || { until: 0 };', unit(['cli-sessions.test.cjs'])],
  ['M27 Core restart leaves open session operations to be replayed', 'src/core-host/cli-sessions.cjs', "if (!OP_DONE.has(op.state)) write({ type: 'OPERATION', sessionId: s.sessionId,", "if (false) write({ type: 'OPERATION', sessionId: s.sessionId,", unit(['cli-sessions.test.cjs'])],
  ['M28 retried session events duplicated', 'src/core-host/cli-sessions.cjs', 'if (seen.has(row.eventId)) { duplicates++; continue; }', '', unit(['cli-sessions.test.cjs'])],
  ['M29 credential redaction removed from history', 'src/core-host/cli-sessions.cjs', ".replace(SECRET, '[REDACTED]')", '', unit(['cli-sessions.test.cjs'])],
  ['M30 subagent list reads every session', 'src/cli/subagents.cjs', "'/api/r9/pandawa/runs?cliSession=' + client.sessionId", "'/api/r9/pandawa/runs'", unit(['cli-sessions.test.cjs'])],
  ['M31 corrupt history lines silently dropped', 'src/core-host/cli-sessions.cjs', 'catch { if (!(tornTail && i === lines.length - 1)) corruptLines.push(i + 1); }', 'catch {}', unit(['cli-sessions.test.cjs'])],
  ['M32 row appended onto a torn line', 'src/core-host/r9-routes.cjs', "(torn ? '\\n' : '') + ", '', unit(['cli-sessions.test.cjs'])],
  ['M33 vanished CLI operations not reconciled on attach', 'src/core-host/cli-sessions.cjs', "if (!OP_DONE.has(op.state)) write({ type: 'OPERATION', sessionId: id,", "if (false) write({ type: 'OPERATION', sessionId: id,", unit(['cli-sessions.test.cjs'])],
  // Agent workspace authority, containment, session isolation and sidebar progress: each mutant removes one protection.
  ["M34 writer accepts junctions/symlinks in the path", "src/core-host/workspace-writer.cjs", "function realDir(p) {\n", "function realDir(p) { return;\n", unit(["workspace-writer.test.cjs"])],
  ["M35 writer writes through a hard-linked or linked target", "src/core-host/workspace-writer.cjs", "if (existing && (existing.isSymbolicLink() || !existing.isFile() || existing.nlink > 1)) fail('TARGET_NOT_REGULAR_FILE');", "", unit(["workspace-writer.test.cjs"])],
  ["M36 writer traversal check removed", "src/core-host/workspace-writer.cjs", "if (!low(target).startsWith(low(root) + path.sep)) fail('OUTSIDE_WORKSPACE');", "", unit(["workspace-writer.test.cjs"])],
  ["M37 writer protected-root check removed", "src/core-host/workspace-writer.cjs", "if (isProtected(root, protectedRoots) || isProtected(target, protectedRoots)) fail('PROTECTED_PATH');", "", unit(["workspace-writer.test.cjs"])],
  ["M38 writer content precondition removed", "src/core-host/workspace-writer.cjs", "if (before !== 'absent' && before !== 'any' && (!existing || sha(fs.readFileSync(target)) !== before)) fail('FILE_CHANGED_SINCE_READ');", "", unit(["workspace-writer.test.cjs"])],
  ["M39 command runs outside the Job Object", "src/core-host/workspace-tools.cjs", "const child = spawn(python, [...sandboxArgs(cwd, exe, readDirs, { allowJobFallback, modeFile }), exe, ...args], { cwd, env: childEnv, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });", "const child = spawn(exe, args, { cwd, env: childEnv, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });", unit(["workspace-writer.test.cjs"])],
  ["M40 Job Object kill-on-close removed", "src/core-host/job-run.py", "LimitFlags = KILL_ON_JOB_CLOSE | ACTIVE_PROCESS | JOB_MEMORY", "LimitFlags = ACTIVE_PROCESS | JOB_MEMORY", unit(["workspace-writer.test.cjs"])],
  ["M41 commands allowed without the containment wrapper", "src/core-host/workspace-tools.cjs", "if (!python || !sandbox.ledger) return resolve({ ok: false, error: 'CONTAINMENT_UNAVAILABLE', exitCode: null, stdout, stderr, durationMs: 0, timedOut });", "if (false) return resolve({ ok: false, error: 'CONTAINMENT_UNAVAILABLE', exitCode: null, stdout, stderr, durationMs: 0, timedOut });", unit(["workspace-writer.test.cjs"])],
  ["M42 agent turn without the session lease", "src/core-host/agent-turns.cjs", "      authorize(cliSession, client);", "", unit(["agent-turns.test.cjs"])],
  ["M43 model context shared across sessions", "src/core-host/agent-turns.cjs", "history: history.get(turn.cliSession) || [], skills:", "history: [...history.values()].flat().slice(-HISTORY_TURNS * 2), skills:", unit(["agent-turns.test.cjs"])],
  ["M44 cancelled turn becomes context", "src/core-host/agent-turns.cjs", "    if (completedLike) {\n      const rows", "    if (true) {\n      const rows", unit(["agent-turns.test.cjs"])],
  ["M45 consequential tool runs without the permission card", "src/core-host/workspace-tools.cjs", "if (answer !== 'once' && answer !== 'session') return { ok: false, error: ctx.signal?.aborted ? 'CANCELLED_NOT_EXECUTED' : 'DENIED_BY_OWNER' };", "if (false) return { ok: false, error: ctx.signal?.aborted ? 'CANCELLED_NOT_EXECUTED' : 'DENIED_BY_OWNER' };", unit(["workspace-tools.test.cjs"])],
  ["M46 workspace confinement removed", "src/core-host/workspace-tools.cjs", "if (!inside(probeReal) || !inside(path.join(probeReal, path.relative(probe, full)))) throw Error('OUTSIDE_WORKSPACE');", "", unit(["workspace-tools.test.cjs"])],
  ["M47 sidebar flame ignores to-do progress", "src/cli/w5-renderer.py", "keep = max(3, round(18 * (0.20 + 0.80 * flame_shown)))", "keep = 18", unit(["sidebar-flame.test.cjs"])],
  // Gap-closing capabilities: undo/redo checkpoints, project memory, resumable interrupted work.
  ["M48 undo ignores files changed since the agent", "src/core-host/checkpoints.cjs", "if (!plan.ready) throw Object.assign(Error('FILE_CHANGED_SINCE_AGENT')", "if (false) throw Object.assign(Error('FILE_CHANGED_SINCE_AGENT')", unit(["checkpoints-memory.test.cjs"])],
  ["M49 undo of a turn that is not the current one", "src/core-host/checkpoints.cjs", "if (!plan || plan.turnId !== turnId) throw", "if (!plan) throw", unit(["checkpoints-memory.test.cjs"])],
  ["M50 redo stack kept after a new change", "src/core-host/checkpoints.cjs", "for (const t of stack(session).slice()) write({ type: 'DROP', session, turnId: t });", "", unit(["checkpoints-memory.test.cjs"])],
  ["M51 writer deletes without an exact-content match", "src/core-host/workspace-writer.cjs", "if (!existing || before === 'absent' || before === 'any') fail('REMOVE_NEEDS_EXACT_CONTENT');", "", unit(["workspace-writer.test.cjs"])],
  ["M52 project memory shared across workspaces", "src/core-host/project-memory.cjs", "const keyOf = root => path.resolve(root).toLowerCase();", "const keyOf = root => 'shared';", unit(["checkpoints-memory.test.cjs"])],
  ["M53 CLI exit recorded as an ordinary cancel (not resumable)", "src/core-host/agent-turns.cjs", "let finalStatus = turn.executionExpired ? 'FAILED' : turn.abort.signal.aborted ? (turn.interruptReason ? 'INTERRUPTED' : 'CANCELLED') : turn.error ? 'FAILED' : 'COMPLETED';", "let finalStatus = turn.executionExpired ? 'FAILED' : turn.abort.signal.aborted ? 'CANCELLED' : turn.error ? 'FAILED' : 'COMPLETED';", unit(["agent-turns.test.cjs"])],
  ["M54 restart leaves a running turn resumable as RUNNING", "src/core-host/agent-turns.cjs", "for (const j of journal.values()) if (j.status === 'RUNNING') note({ type: 'END', turnId: j.turnId, status: 'INTERRUPTED', reason: 'CORE_RESTARTED_DURING_TURN' });", "", unit(["agent-turns.test.cjs"])],
  ["M55 intro flame centred row by row (silhouette distorted vs the sidebar)", "src/cli/w5-renderer.py", "flame_rows = [Text(line, style=f\"bold {color_of(index)}\") for index, line in enumerate(grid)]", "flame_rows = [Text(line.rstrip(), style=f\"bold {color_of(index)}\") for index, line in enumerate(grid)]", unit(["flame-authority.test.cjs"])],
  ["M56 shrunk sidebar flame re-samples each animation frame (jitter, detached spark)", "src/cli/w5-renderer.py", "scaled_rows, out_w = (grid, art_w) if keep == len(art) else scaled_flame(keep, animated)", "scaled_rows, out_w = (grid, art_w)", unit(["flame-authority.test.cjs"])],
  ["M57 running response box border does not glow", "src/cli/w5-renderer.py", "border_color = glow_colour() if active_response else module.T_PRIMARY", "border_color = module.T_PRIMARY", unit(["flame-authority.test.cjs"])],
  ["M58 palette ignores Up/Down (Enter always runs the first match)", "src/cli/w5-input.cjs", "if(['up','down'].includes(key.name)&&!key.ctrl){const items=this.paletteNow();", "if(false){const items=this.paletteNow();", unit(["discovery.test.cjs"])],
  ["M59 Settings view shows the typed API key", "src/cli/settings-center.cjs", "value: this.secret ? '•'.repeat(Math.min(24, this.secret.length)) : '',", "value: this.secret ? this.secret : '',", unit(["settings-center.test.cjs"])],
  ["M60 Settings validation bypassed", "src/cli/settings-center.cjs", "this.errors = e; return !Object.keys(e).length;", "this.errors = e; return true;", unit(["settings-center.test.cjs"])],
  ["M61 Settings provider apply skips the Owner confirmation", "src/cli/subagents.cjs", "if (!await confirmOwner({ action: 'settings apply provider'", "if (false && !await confirmOwner({ action: 'settings apply provider'", unit(["settings-center.test.cjs"])],
  ["M62 typed API key kept in memory after Apply", "src/cli/settings-center.cjs", "const apiKey = this.secret || undefined; this.secret = '';", "const apiKey = this.secret || undefined;", unit(["settings-center.test.cjs"])],
  ["M63 Settings ignores mouse clicks on its controls", "src/cli/w5-input.cjs", "if(hit)Promise.resolve(this.settingsCenter.click(hit))", "if(false)Promise.resolve(this.settingsCenter.click(hit))", unit(["settings-center.test.cjs"])],
  ["M64 Settings panel background painted over chips, buttons and focus", "src/cli/w5-renderer.py", "part = Text(\"\", style=f\"on {module.T_PANEL}\"); part.append(\"\u2502 \", style=edge); part.append_text(cell); part.append(\" \u2502\", style=edge)", "part = Text(\"\", style=f\"on {module.T_PANEL}\"); part.append(\"\u2502 \", style=edge); part.append_text(cell); part.append(\" \u2502\", style=edge); part.stylize(f\"on {module.T_PANEL}\")", unit(["settings-center.test.cjs"])],
  ["M65 header drops or cuts the Setting label when the workspace path is long", "src/cli/w5-renderer.py", "                        if left.cell_len > room:", "                        if False:", unit(["visual-design.test.cjs"])],
  ["M66 intro logo frozen at rest", "src/cli/w5-renderer.py", "width = tui._text_width()\n                animated = tui.banner_mode != \"static\"\n                # Intro flame = the sidebar flame at full size", "width = tui._text_width()\n                animated = False\n                # Intro flame = the sidebar flame at full size", unit(["flame-authority.test.cjs"])],
  ["M67 intro flame cropped from the top on short windows", "src/cli/w5-renderer.py", "fit = space - len(body) - len(card_rows) - len(notice_rows)", "fit = 99", unit(["flame-authority.test.cjs"])],
  ["M68 every tick erases and redraws every row (flash anywhere on screen)", "src/cli/w5-input.cjs", "else for(let i=0;i<lines.length;i++)if(lines[i]!==prev[i])out+='\\x1b['+(i+1)+';1H'+lines[i]+'\\x1b[0m\\x1b[K';", "else for(let i=0;i<lines.length;i++)out+='\\x1b['+(i+1)+';1H\\x1b[2K'+lines[i];", unit(["discovery.test.cjs"])],
  ["M69 shrunk flame edges follow each frame (outline wobbles)", "src/cli/w5-renderer.py", "rows.append(\"\".join(\".\" if i in (left, right) else (fire_row[i] if left < i < right else \" \") for i in range(out_w)))", "rows.append(fire_row)", unit(["flame-authority.test.cjs"])],
  ["M70 shrunk flame stops burning (static silhouette only)", "src/cli/w5-renderer.py", "                    if animated:\n                        frame_grid, frame_w, _ = flame_art(True)", "                    if False:\n                        frame_grid, frame_w, _ = flame_art(True)", unit(["flame-authority.test.cjs"])],
  ["M71 Settings/chrome clicks reach controls under the Owner modal", "src/cli/w5-input.cjs", "else if(event.kind==='mouse_down'&&!this.pick&&!this.approval&&!this.search&&event.button!=='right'&&this.chromeClick(event)){}", "else if(event.kind==='mouse_down'&&!this.pick&&!this.search&&event.button!=='right'&&this.chromeClick(event)){}", unit(["discovery.test.cjs"])],
  ["M72 turn event stream without heartbeat (slow model calls cut after 5 s of silence)", "src/core-host/agent-turns.cjs", "const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': hb\\n\\n'); }, HEARTBEAT_MS);", "const heartbeat = setInterval(() => {}, HEARTBEAT_MS);", [path.join(work, 'tests/turn-transport-e2e.cjs'), path.join(work, 'transport-' + Date.now() + '.jsonl'), 'slow-12s']],
  ["M73 resumed stream re-delivers events already seen (duplicate cards / tool rows)", "src/cli/service.cjs", "const deliver = async event => { if (event.seq < next) return; next = event.seq + 1;", "const deliver = async event => { next = event.seq + 1;", unit(["turn-events.test.cjs"])],
  ["M74 turn finished during a Core restart is never delivered (journal final ignored)", "src/cli/service.cjs", "if (status && status.live === false && status.final) {", "if (false) {", unit(["turn-events.test.cjs"])],
  ["M75 reconnect attempts unbounded", "src/cli/service.cjs", "if (failures > MAX_RECONNECTS) throw Object.assign(Error('TURN_STREAM_LOST')", "if (false) throw Object.assign(Error('TURN_STREAM_LOST')", unit(["turn-events.test.cjs"])],
  ["M76 command started without the AppContainer (Job Object only)", "src/core-host/job-run.py", "    if not kernel32.UpdateProcThreadAttribute(attributes, 0, attribute_security_capabilities,", "    if False and not kernel32.UpdateProcThreadAttribute(attributes, 0, attribute_security_capabilities,", unit(["workspace-writer.test.cjs"])],
  ["M77 sandbox write grant widened to the workspace's parent", "src/core-host/workspace-tools.cjs", "'--grant-rw', workspace,", "'--grant-rw', path.dirname(workspace),", unit(["workspace-writer.test.cjs"])],
  ["M79 reasoning streamed as the answer (<think> not separated)", "src/core-host/agent-turns.cjs", "if (chunk?.delta) emitText(split.feed(chunk.delta));", "if (chunk?.delta) emitText({ answer: chunk.delta, reasoning: '' });", [path.join(work, 'tests/turn-transport-e2e.cjs'), path.join(work, 'transport-think-' + Date.now() + '.jsonl'), 'think-split']],
  ["M80 provider failures left unclassified (Owner sees raw codes only)", "src/core-host/agent-turns.cjs", "errorKind: finalStatus === 'FAILED' ? providerErrorKind(turn.error) : null,", "errorKind: null,", [path.join(work, 'tests/turn-transport-e2e.cjs'), path.join(work, 'transport-http-' + Date.now() + '.jsonl'), 'provider-http-401']],
  ["M81 remembered key written as plaintext (DPAPI skipped)", "src/core-host/key-store.cjs", "const blob = run('protect', id, Buffer.from(key, 'utf8'));", "const blob = Buffer.from(key, 'utf8');", unit(["key-store.test.cjs"])],
  ["M82 resume displaces a window that keeps its lease (waits forever)", "src/cli/session-history.cjs", "if (error.message !== 'SESSION_ATTACHED_ELSEWHERE' || Date.now() >= deadline) throw error;", "if (error.message !== 'SESSION_ATTACHED_ELSEWHERE') throw error;", unit(["session-resume-wait.test.cjs"])],
  ["M78 writer existence check follows a junction (a denied target reads as absent)", "src/core-host/workspace-writer.cjs", "    if (create && !fs.lstatSync(cur, { throwIfNoEntry: false })) fs.mkdirSync(cur);", "    if (create && !fs.existsSync(cur)) fs.mkdirSync(cur);", unit(["workspace-writer.test.cjs"])],
  // Computer-Use (Core-owned desktop broker): each mutant removes one protection.
  // Note: no mutant for the stop *generation* counter — `state.stopped` is sticky for the host
  // lifetime and never reset, so the latch alone already rejects every queued operation; the
  // generation check is belt-and-braces with no observable behaviour to detect (a mutant there
  // was removed after it survived both the old and the new emergency-stop phase).
  ["M83 emergency stop does not latch (desktop control re-arms)", "src/core-host/computer-use.cjs", "if (ctx.sessionKey) state.stoppedSessions.add(String(ctx.sessionKey));\n         else state.stopped = true;", "if (false) state.stoppedSessions.add(String(ctx.sessionKey));\n         else state.stopped = false;", unit(["computer-use.test.cjs"])],
  ["M85 desktop operations run concurrently (serialization removed)", "src/core-host/computer-use.cjs", "const run = state.chain.then(() => {", "const run = Promise.resolve().then(() => {", unit(["computer-use.test.cjs"])],
  ["M86 input dispatched outside the authorized target window", "src/core-host/desktop-broker.py", "            rect = None\n            if expect_hwnd is not None:", "            rect = None\n            if False:", unit(["computer-use.test.cjs"])],
  ["M87 typed input skips the foreground re-verification", "src/core-host/desktop-broker.py", "        elif op == \"type\":\n            fg = verify_foreground(command.get(\"expect_hwnd\"), command.get(\"expect_title\"))\n            if fg is None:", "        elif op == \"type\":\n            fg = verify_foreground(command.get(\"expect_hwnd\"), command.get(\"expect_title\"))\n            if False:", unit(["computer-use.test.cjs"])],
  ["M88 browser follows redirects off the authorized origin", "src/core-host/computer-use.cjs", "if (page && new URL(page.url).origin !== origin) throw Error('BROWSER_REDIRECT_REFUSED');", "if (false) throw Error('BROWSER_REDIRECT_REFUSED');", unit(["computer-use.test.cjs"])],
  ["M89 browser expect predicates always report success", "src/core-host/computer-use.cjs", "if (expect.kind === 'text') verified = page.text.includes(String(expect.value).slice(0,200));", "if (expect.kind === 'text') verified = true;", unit(["computer-use.test.cjs"])],
  ["M90 observe reports vision capability the provider does not have", "src/core-host/computer-use.cjs", "visionAvailable: vision(), visionNote: vision() ?", "visionAvailable: true, visionNote: vision() ?", unit(["computer-use.test.cjs"])],
  // M91 is detected by the E2E's move phase (C2): the click path positions the cursor with
  // SetCursorPos first, and SendInput button events with MOUSEEVENTF_ABSOLUTE do not reposition
  // the cursor on this Windows build — the ABSOLUTE coordinates are actually consumed by the
  // move action (MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE), which phase C2 asserts.
  ["M91 mouse coordinates sent as pixels under MOUSEEVENTF_ABSOLUTE", "src/core-host/desktop-broker.py", "        nx, ny = normalize_point(x, y)", "        nx, ny = int(x), int(y)", unit(["computer-use.test.cjs"])],
  ["M92 consequential Computer-Use runs without the Owner card", "src/core-host/computer-use.cjs", "const existing = await authority.evaluate(op, scope).catch(() => null);\n    if (!existing?.allowed) {", "const existing = await authority.evaluate(op, scope).catch(() => null);\n    if (false) {", unit(["computer-use.test.cjs"])],
  ["M93 unverified model receives screenshot pixels", "core-snapshot/src/ai/executors/RuntimeExecutor.js", "value?.visionCapability !== \"verified\" ||", "false ||", unit(["computer-use-multimodal.test.cjs"])],
  ["M94 freehand path escapes the authorized target window", "src/core-host/desktop-broker.py", "                    if any(not point_in_rect(rect, p[0], p[1]) for p in points):", "                    if False:", unit(["computer-use.test.cjs"])],
];
// Inspect source anchors and fixture endpoints without copying or executing a mutant.
if (preflight) {
  const checks = mutants.map(([name, file, pattern, , args]) => {
    const src = path.join(root, file);
    const matches = fs.existsSync(src) ? fs.readFileSync(src, 'utf8').split(pattern).length - 1 : 0;
    const fixtures = args.filter(a => /[.]c?js$/.test(a));
    const missing = fixtures.some(f => !fs.existsSync(f));
    const livePort = fixtures.some(f => fs.existsSync(f) && /\b29623\b/.test(fs.readFileSync(f, 'utf8')));
    return { id: name.split(' ')[0], matches, missing, livePort };
  });
  const report = { scope: 'preflight_only', executed: 0, checks,
    drift: checks.filter(c => c.matches !== 1).map(c => c.id),
    live: checks.filter(c => c.livePort).map(c => c.id),
    missing: checks.filter(c => c.missing).map(c => c.id) };
  const dest = process.argv.slice(2).find(a => a !== '--preflight');
  if (dest) fs.writeFileSync(dest, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, checks: checks.length }));
  process.exit(report.drift.length || report.live.length || report.missing.length ? 1 : 0);
}
const results = [];
// Sandbox grants made while a mutant ran are revoked from the ledgers the tests wrote (scripts/revoke-sandbox-grants.cjs).
const LEDGER_ROOTS = ['D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021', require('node:os').tmpdir()];
function revokeSince(t) {
  const ledgers = LEDGER_ROOTS.flatMap(d => { try { return fs.readdirSync(d).filter(n => n.startsWith('sandbox-ledger-')).map(n => path.join(d, n, 'sandbox-grants.jsonl')); } catch { return []; } })
    .filter(f => { try { return fs.statSync(f).mtimeMs >= t - 1000; } catch { return false; } });
  const r = require('./revoke-sandbox-grants.cjs').revoke(ledgers);
  if (r.failed.length) throw Error('SANDBOX_REVOKE_FAILED ' + JSON.stringify(r.failed).slice(0, 300));
}
// DAMAR_MUTANTS_ONLY=M55,M56 runs a subset for development; a subset run never reports pass.
const only = (process.env.DAMAR_MUTANTS_ONLY || '').split(',').filter(Boolean);
for (const [name, file, from, to, args] of mutants) {
  if (only.length && !only.some(id => name.startsWith(id + ' '))) continue;
  const target = path.join(work, file), original = fs.readFileSync(target, 'utf8');
  const count = original.split(from).length - 1;
  if (count !== 1) { results.push({ name, file, applied: false, reason: 'PATTERN_COUNT_' + count, killed: false }); continue; }
  fs.writeFileSync(target, original.replace(from, to));
  const started = Date.now();
  const run = spawnSync(node, args, { cwd: work, encoding: 'utf8', timeout: 180000, env: { ...process.env, NODE_OPTIONS: '' } });
  fs.writeFileSync(target, original);
  revokeSince(started);   // a mutant may have granted the sandbox more than it should (M77): take every grant of this run back
  results.push({ name, file, applied: true, exitCode: run.status, timedOut: run.error?.code === 'ETIMEDOUT', killed: !run.error && !run.signal && Number.isInteger(run.status) && run.status !== 0 });
}
// Some E2E tests use the real desktop (Computer-Use) and native console. Keep the baseline
// serial so independent suites cannot steal focus/input from the fixture or one another.
const baseline = spawnSync(node, ['--test', '--test-concurrency=1', ...fs.readdirSync(path.join(work, 'tests')).filter(f => f.endsWith('.test.cjs')).map(f => path.join(work, 'tests', f))], { cwd: work, encoding: 'utf8', timeout: 600000 });
const report = { classification: 'DEVELOPER_SAFETY_MUTATION (not independent red-team)', work, unmutatedBaselineExit: baseline.status, unmutatedBaselineFailures: String(baseline.stdout || '').split('\n').filter(l => /^not ok|^# (pass|fail)/.test(l.trim())).slice(0, 20), mutants: results.length, killed: results.filter(r => r.killed).length, survived: results.filter(r => r.applied && !r.killed).map(r => r.name), notApplied: results.filter(r => !r.applied).map(r => r.name), results };
report.subset = only.length ? only : null;
report.pass = !only.length && !baseline.error && baseline.status === 0 && report.killed === results.length;
fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pass: report.pass, baseline: baseline.status, killed: report.killed, of: results.length, survived: report.survived, notApplied: report.notApplied }));
process.exitCode = report.pass ? 0 : 1;
