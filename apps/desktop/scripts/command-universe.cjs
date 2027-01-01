'use strict';
// G2 census: candidate registry vs Owner Live HUD HTML (31) vs original W5 static registry (52 + hidden).
// The HTML dispositions below are authored independently of the registry, so a missing command fails the check.
// Usage: node scripts/command-universe.cjs <out.json>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const registry = require('../src/cli/command-registry.cjs');
const HTML = require('node:path').join(__dirname, '../../../ui-prototypes/uix-w5-visual-prototype') + '/cli_damar/damar_cli_live_hud_tui_preview.html';
const ORIGINAL = process.env.DAMAR_W5_ARCHIVE || path.join(__dirname, '../evidence/completion-20261114-105027/ORIGINAL_COMMAND_DISPOSITION_POST_TOOLS.json');

const AVAILABLE = 'AVAILABLE', READ_ONLY = 'READ_ONLY', OWNER_GATED = 'OWNER_GATED', UNAVAILABLE = 'UNAVAILABLE', PROTOTYPE_ONLY = 'PROTOTYPE_ONLY', OUT = 'FUTURE_OUT_OF_SCOPE';
const html = {
  '/help': [AVAILABLE, 'help', 'Registry-driven help and per-command help'],
  '/settings': [AVAILABLE, 'settings', 'Six-card Settings; catalog actions dispatch canonical list commands'],
  '/connect': [AVAILABLE, 'connect', 'Provider picker + connect: your own OpenAI-compatible connections plus presets that only prefill the URL (https any host, http only this computer; validated by /models metadata); runs need an Owner model grant (provider allow); API key via --key-env, never displayed'],
  '/model': [AVAILABLE, 'model', 'Model picker/list/use for the active provider from Core metadata; Owner-confirmed; last selection persisted in the private profile and restored on start'],
  '/permission': [READ_ONLY, 'permission', 'Shows the only autonomy profile, ask: every write, edit, command and delegation asks on the permission card; other profiles are not available'],
  '/plan': [AVAILABLE, 'plan', 'Real Core plan with synthetic text; revise/approve/execute/verify are distinct operations'],
  '/review': [AVAILABLE, 'review', 'Agent turn with read-only workspace tools (offline fixture provider)'],
  '/commit': [PROTOTYPE_ONLY, null, 'Git writes forbidden by Owner boundary'],
  '/cost': [AVAILABLE, 'usage', 'Alias of usage: receipt-based session counts; no cost estimate without rate provenance'],
  '/context': [READ_ONLY, 'context', 'context status: live Core context snapshot projected to provider/model/counts; context-window occupancy not reported by Core (UNAVAILABLE, not fabricated)'],
  '/compact': [UNAVAILABLE, null, 'Core context pipeline trims the conversation itself (8 recent + relevant messages)'],
  '/memory': [AVAILABLE, 'memory', 'Project memory of the workspace (list, add/forget with approval); memory stats = live Core memory counts'],
  '/agents': [READ_ONLY, 'agents', 'Live Core GET /api/v1/console/agents, Pandawa projection'],
  '/subagent': [AVAILABLE, 'subagent', 'Owner-gated Pandawa runs via canonical agentHub in the isolated Core; provider is the OFFLINE fixture only (live provider delegation not authorized)'],
  '/skills': [UNAVAILABLE, 'skills', 'No canonical Skills contract (skillRegistry.js 0 bytes); damarSkills plugin tools are visible in tools list'],
  '/mcp': [READ_ONLY, 'mcp', 'Live Core GET /api/v1/console/mcp/servers; admin routes canonical mcpManagerOnly'],
  '/plugins': [READ_ONLY, 'plugins', 'Live Core GET /api/v1/console/plugins'],
  '/sandbox': [READ_ONLY, 'sandbox', 'Workspace boundary, writer, command allowlist, Job Object containment, network disclosure (Core readback)'],
  '/add-dir': [UNAVAILABLE, null, 'The workspace stays one directory (the launch directory); a local setting cannot grant scope'],
  '/diff': [AVAILABLE, 'diff', 'Files Damar changed in this session (+/- lines)'],
  '/undo': [AVAILABLE, 'undo', 'Core checkpoints: whole-turn restore, verified, permission card, refused if a file changed since'],
  '/redo': [AVAILABLE, 'redo', 'Core checkpoints: re-apply the undone turn, verified, permission card'],
  '/checkpoints': [READ_ONLY, 'checkpoints', 'List of Damar file changes per turn (Core checkpoint journal)'],
  '/sessions': [AVAILABLE, 'sessions', 'Saved-session picker from the Core session ledger (resume, search)'],
  '/export': [AVAILABLE, 'export', 'Transcript to Markdown in the private profile directory'],
  '/themes': [AVAILABLE, 'themes', 'Five themes; private-session persistence'],
  '/banner': [AVAILABLE, 'banner', 'flame|static; private-session persistence'],
  '/details': [AVAILABLE, 'details', 'Session-only'],
  '/sidebar': [AVAILABLE, 'sidebar', 'Session-only'],
  '/doctor': [READ_ONLY, 'doctor', 'Endpoint and dependency status'],
  '/clear': [AVAILABLE, 'clear', 'Visible transcript only; holds/session/Core unchanged'],
};
const htmlText = fs.readFileSync(HTML, 'utf8');
const block = htmlText.slice(htmlText.indexOf('const COMMANDS = ['), htmlText.indexOf('];', htmlText.indexOf('const COMMANDS = [')));
const htmlCommands = [...block.matchAll(/\["(\/[a-z][a-z0-9-]*)"/g)].map(m => m[1]);
const archive = fs.existsSync(ORIGINAL) ? fs.readFileSync(ORIGINAL) : null;
const original = archive ? JSON.parse(archive.toString('utf8').replace(/^\uFEFF/, '')) :
  { registeredStaticCommands: null, hiddenStaticCommands: null, rows: [] };
const errors = [];
if (htmlCommands.length !== 31 || new Set(htmlCommands).size !== 31) errors.push('HUD_COUNT_OR_DUPLICATE');
if (registry.entries.length !== 52) errors.push('CURRENT_REGISTRY_COUNT');
for (const c of htmlCommands) if (!html[c]) errors.push('HTML_COMMAND_WITHOUT_DISPOSITION ' + c);
for (const c of Object.keys(html)) if (!htmlCommands.includes(c)) errors.push('DISPOSITION_NOT_IN_HTML ' + c);
for (const [c, [status, op]] of Object.entries(html)) {
  if (op && !registry.describe(op)) errors.push('MAPPED_OPERATION_MISSING ' + c + ' -> ' + op);
  if ([AVAILABLE, READ_ONLY].includes(status) && !op) errors.push('AVAILABLE_WITHOUT_OPERATION ' + c);
}
const handlers = new Map();
for (const e of registry.entries) { const k = e.handler + '|' + (e.api || e.name); handlers.set(k, (handlers.get(k) || []).concat(e.name)); }
const duplicateEffects = [...handlers.values()].filter(v => v.length > 1);
const currentPass = errors.length === 0 && duplicateEffects.length === 0;
if (!archive) errors.push('ORIGINAL_W5_ARCHIVE_MISSING');
else if (original.registeredStaticCommands !== 52 || !Number.isInteger(original.hiddenStaticCommands)
    || original.hiddenStaticCommands < 0 || original.rows.length !== 52 + original.hiddenStaticCommands
    || original.rows.some(r => !r.command || !r.disposition)
    || new Set(original.rows.map(r => r.command)).size !== original.rows.length)
  errors.push('INCOMPLETE_ORIGINAL_W5_ARCHIVE');
const universe = {
  currentPass, archiveSha256: archive && crypto.createHash('sha256').update(archive).digest('hex'),
  generatedUtc: new Date().toISOString(),
  sources: { html: { path: HTML, sha256: crypto.createHash('sha256').update(htmlText).digest('hex'), advertised: htmlCommands.length }, original: { path: ORIGINAL, staticRegistered: original.registeredStaticCommands, hidden: original.hiddenStaticCommands } },
  candidate: { canonical: registry.entries.length, aliases: Object.keys(registry.aliases).length, entries: registry.entries.map(e => ({ id: e.name, usage: e.usage, kind: e.kind, authorization: e.authorization, handler: e.handler, api: e.api, status: e.status, aliases: Object.keys(registry.aliases).filter(a => registry.aliases[a] === e.name) })) },
  htmlDisposition: htmlCommands.map(c => ({ command: c, status: html[c]?.[0], operation: html[c]?.[1], justification: html[c]?.[2] })),
  htmlCounts: Object.values(html).reduce((a, [s]) => (a[s] = (a[s] || 0) + 1, a), {}),
  originalDisposition: original.rows.map(r => ({ command: r.command, disposition: r.disposition, currentCommands: r.currentCommands })),
  originalCounts: original.rows.reduce((a, r) => (a[r.disposition] = (a[r.disposition] || 0) + 1, a), {}),
  dynamicNamespaces: { tools: 'DISCOVERY_ONLY: live Core tools list projects id/pluginId (66 total, 64 shown, truncated); no dynamic dispatch exists or is permitted from discovery', plugins: 'DISCOVERY_ONLY', mcp: 'DISCOVERY_ONLY', skills: 'UNAVAILABLE_NO_CONTRACT', dynamicInvocationRoutes: 0 },
  unresolvedRequired: errors.length, duplicateEffectHandlers: duplicateEffects, errors,
};
universe.pass = errors.length === 0 && duplicateEffects.length === 0 && htmlCommands.length === 31;
fs.writeFileSync(process.argv[2], JSON.stringify(universe, null, 2));
// Human docs are generated from the same data so they cannot drift from the registry.
const dir = path.dirname(process.argv[2]), cell = s => String(s ?? '').replace(/\|/g, '\\|');
fs.writeFileSync(path.join(dir, 'COMMAND_REFERENCE.md'), ['# DAMAR CLI command reference', '', `Generated from the live registry (${universe.candidate.canonical} canonical commands, ${universe.candidate.aliases} aliases). Leading \`/\` is optional. Tab inserts a draft and never executes. Help never dispatches an operation.`, '',
  '| command | usage | aliases | kind | authorization | backend | status |', '|---|---|---|---|---|---|---|',
  ...universe.candidate.entries.map(e => `| ${e.id} | \`${cell(e.usage)}\` | ${e.aliases.join(', ')} | ${e.kind} | ${cell(e.authorization)} | ${cell(e.api || e.handler)} | ${e.status} |`), ''].join('\n'));
fs.writeFileSync(path.join(dir, 'MIGRATION_FROM_OLD_COMMANDS.md'), ['# Migration from Owner Live HUD / original W5 commands', '', '## Live HUD HTML palette (31 entries)', '', '| HTML command | status | DAMAR CLI operation | reason |', '|---|---|---|---|',
  ...universe.htmlDisposition.map(r => `| ${r.command} | ${r.status} | ${r.operation || '-'} | ${cell(r.justification)} |`), '', `## Original W5 static registry (${original.registeredStaticCommands} + ${original.hiddenStaticCommands} hidden)`, '', '| original | disposition | current |', '|---|---|---|',
  ...universe.originalDisposition.map(r => `| ${r.command} | ${r.disposition} | ${(r.currentCommands || []).join(', ') || '-'} |`), '', 'Dynamic plugin/tool/MCP namespaces are discovery-only: the CLI lists Core-projected IDs and never invokes them.', ''].join('\n'));
console.log(JSON.stringify({ pass: universe.pass, currentPass, canonical: universe.candidate.canonical, aliases: universe.candidate.aliases, html: htmlCommands.length, htmlCounts: universe.htmlCounts, originalCounts: universe.originalCounts, duplicateEffects: duplicateEffects.length, errors }));
process.exitCode = universe.pass ? 0 : 1;
