'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRuntimeComposition } = require('../src/ui-platform/runtimeComposition');
const { createR9R3SelfHealingFixture } = require('../src/ui-platform/isolatedSelfHealingAdapter');
const agentHub = require('../src/services/agentHub');
const watchdogModule = require('../src/autonomy/watchdog');

const root = path.resolve(__dirname, '..');
const prototypeRoot = path.join(root, 'ui-prototypes');
const adapterRoot = path.join(__dirname, 'preview-adapters');
const selfHealingFixture = createR9R3SelfHealingFixture();
const composition = createRuntimeComposition({ agentHub, watchdogClass: watchdogModule.Watchdog,
    isolatedSelfHealingEngine: selfHealingFixture.engine });

function safeFile(base, requestPath) {
    const resolvedBase = path.resolve(base);
    const candidate = path.resolve(resolvedBase, requestPath);
    return candidate.startsWith(resolvedBase + path.sep) ? candidate : null;
}

function sendFile(res, file) {
    const ext = path.extname(file).toLowerCase();
    const contentType = ext === '.html' ? 'text/html; charset=utf-8'
        : ext === '.js' ? 'text/javascript; charset=utf-8'
            : ext === '.css' ? 'text/css; charset=utf-8'
                : ext === '.json' ? 'application/json; charset=utf-8'
                    : 'application/octet-stream';
    res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
}

function sendJson(res, status, value) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value));
}

function syntheticUiRead(route) {
    const snapshot = composition.snapshot();
    const incident = snapshot.incidents[0] ?? null;
    const projection = {
        success: true,
        data: {
            simulated: true,
            shadow: true,
            authority_relevance: 'none',
            provenance: 'R9R2_OFFLINE_OWNER_BOUND_SHADOW',
            freshness: 'LIVE',
            voice: { available: false, state: 'Unavailable' },
            mission: snapshot.execution.taskId ? {
                mission_id: snapshot.execution.taskId,
                title: 'R9R3 synthetic runtime cycle',
                state: snapshot.execution.status,
                activity: snapshot.execution.summary,
                verificationResult: snapshot.execution.status === 'COMPLETED' ? 'Synthetic fixture completed' : null,
                progress: snapshot.execution.status === 'COMPLETED' ? 1 : 0.5
            } : null,
            notifications: incident ? [{
                notification_id: null,
                summary: 'Synthetic Watchdog incident; status only, no action authority.',
                source_ref: { entity_type: 'security_incident', entity_id: incident.id },
                target_surfaces: ['idle_presence'],
                privacy_sensitivity: 'NORMAL'
            }] : [],
            messages: []
        }
    };
    if (route === '/api/ui/presence/state') return projection;
    if (route === '/api/ui/approvals') return { success: true, data: [], simulated: true, provenance: projection.data.provenance };
    if (route === '/api/ui/missions') return { success: true, data: projection.data.mission ? [projection.data.mission] : [], simulated: true, provenance: projection.data.provenance };
    if (route === '/api/ui/notifications') return { success: true, data: projection.data.notifications, simulated: true, provenance: projection.data.provenance };
    return null;
}

async function readJsonBody(req, maxBytes = 32768) {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) throw new Error('request too large');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function sendPrototypeHtml(res, file, adapterName) {
    const adapterUrl = `/__preview-adapters/${adapterName}`;
    const islandScripts = adapterName === 'idle-presence.js'
        ? '<script src="/__preview-adapters/damar-island-fsm.js" defer></script><script src="/__preview-adapters/argon-character-engine.js" defer></script><script src="/__preview-adapters/damar-island.js" defer></script>'
        : '';
    const html = fs.readFileSync(file, 'utf8').replace(/<\/body\s*>/i,
        `${islandScripts}<script src="${adapterUrl}" defer></script></body>`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
}

function sendInternalUix(res) {
    const file = path.join(root, 'dist/uix-w4/index.html');
    const notice = '<aside role="note" aria-label="Internal UIX shell notice" style="position:fixed;z-index:2147483647;top:6px;left:50%;transform:translateX(-50%);padding:5px 10px;border:1px solid #b7a06d;border-radius:8px;background:#08090bf2;color:#f1ddb0;font:600 10px/1.3 system-ui,sans-serif;pointer-events:none">INTERNAL W4 FOUNDATION · NOT THE DASHBOARD · CC2 IS THE DASHBOARD</aside>';
    const html = fs.readFileSync(file, 'utf8').replace('<div id="app"></div>', `<div id="app"></div>${notice}`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/__r9r2/runtime-status') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(composition.snapshot()));
        return;
    }
    if (url.pathname === '/__offline-cli/v1/models' && req.method === 'GET') {
        sendJson(res, 200, { data: [{ id: 'damar-r9r3-offline-preview', object: 'model', owned_by: 'local-fixture' }] });
        return;
    }
    if (url.pathname === '/__offline-cli/v1/chat/completions' && req.method === 'POST') {
        try {
            const request = await readJsonBody(req);
            if (request.stream === true) {
                sendJson(res, 400, { error: { message: 'Offline CLI preview accepts non-streamed, read-only text only.' } });
                return;
            }
            sendJson(res, 200, {
                id: 'chatcmpl-r9r3-offline-preview', object: 'chat.completion', created: 0,
                model: 'damar-r9r3-offline-preview',
                choices: [{ index: 0, message: { role: 'assistant', content: 'R9R3 OFFLINE CLI PREVIEW. This response is synthetic; no canonical conversation, provider, tool, or host action was invoked.' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
                simulated: true, authority_relevance: 'none'
            });
        } catch {
            sendJson(res, 400, { error: { message: 'Invalid or oversized preview request.' } });
        }
        return;
    }
    if (url.pathname.startsWith('/api/ui/')) {
        if (req.method === 'GET') {
            const value = syntheticUiRead(url.pathname);
            if (value) { sendJson(res, 200, value); return; }
            sendJson(res, 404, { success: false, error: 'READ_ROUTE_UNAVAILABLE' });
            return;
        }
        // The preview has no session-bound canonical authority. Never accept
        // conversation, approval, notification, or command mutations here.
        sendJson(res, 503, { success: false, error: 'CANONICAL_AUTHORITY_UNAVAILABLE', simulated: true });
        return;
    }
    if (url.pathname === '/api/cc2/projection') {
        sendFile(res, path.join(root, 'cc2/src/cc2/projection.fixture.json'));
        return;
    }
    if (url.pathname.startsWith('/__preview-adapters/')) {
        const name = url.pathname.slice('/__preview-adapters/'.length);
        if (name === 'damar-island-fsm.js') {
            sendFile(res, path.join(prototypeRoot, 'w5/damar-island-fsm.js'));
            return;
        }
        if (name === 'argon-character-engine.js') {
            sendFile(res, path.join(prototypeRoot, 'w5/argon-character-engine.js'));
            return;
        }
        if (name.startsWith('argon-assets/')) {
            const rel = name.slice('argon-assets/'.length);
            const file = safeFile(path.join(prototypeRoot, 'w5/third_party/argon-damar'), rel);
            if (file && fs.existsSync(file) && fs.statSync(file).isFile()) { sendFile(res, file); return; }
            res.writeHead(404); res.end('not found'); return;
        }
        if (!['idle-presence.js', 'mobile.js', 'cc2-runtime.js', 'damar-island.js'].includes(name)) { res.writeHead(404); res.end('not found'); return; }
        sendFile(res, path.join(adapterRoot, name));
        return;
    }
    if (url.pathname === '/s/damaricon-clean.PNG') {
        sendFile(res, path.join(prototypeRoot, 'w5/damaricon-clean.png'));
        return;
    }
    if (url.pathname === '/mobile' || url.pathname === '/mobile/') {
        sendPrototypeHtml(res, path.join(prototypeRoot, 'mobile/mobile.html'), 'mobile.js');
        return;
    }
    if (url.pathname === '/mobile/index.html') {
        sendPrototypeHtml(res, path.join(prototypeRoot, 'mobile/mobile.html'), 'mobile.js');
        return;
    }
    if (url.pathname === '/cc2' || url.pathname === '/cc2/') {
        sendPrototypeHtml(res, path.join(root, 'cc2/output/damar_control_center.html'), 'cc2-runtime.js');
        return;
    }
    if (url.pathname === '/presence' || url.pathname === '/presence/') {
        res.writeHead(302, { location: '/s/idle_presence?r9r2-demo=1' }); res.end();
        return;
    }
    if (url.pathname === '/s/idle_presence') {
        sendPrototypeHtml(res, path.join(prototypeRoot, 'w5/idle_present.html'), 'idle-presence.js');
        return;
    }
    if (url.pathname === '/uix' || url.pathname === '/uix/') {
        sendInternalUix(res);
        return;
    }
    if (url.pathname === '/') {
        res.writeHead(302, { location: '/cc2?r9r2-demo=1' }); res.end();
        return;
    }
    if (url.pathname.startsWith('/uix/')) {
        const file = safeFile(path.join(root, 'dist/uix-w4'), url.pathname.slice('/uix/'.length));
        if (file && fs.existsSync(file) && fs.statSync(file).isFile()) sendFile(res, file);
        else { res.writeHead(404); res.end('not found'); }
        return;
    }
    res.writeHead(404); res.end('not found');
});

async function start() {
    composition.start();
    composition.projectProvider({ name: 'model-alpha', category: 'model', latencyMs: 42, ok: true });
    composition.projectProvider({ name: 'gateway-beta', category: 'gateway', latencyMs: 1200, ok: true });
    composition.projectProvider({ name: 'memory-gamma', category: 'memory', latencyMs: 5100, ok: true });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(2906, '127.0.0.1', resolve); });
    const address = server.address();
    const base = `http://127.0.0.1:${address.port}`;
    console.log(JSON.stringify({ status: 'READY', runId: 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111',
        runtime: `${base}/__r9r2/runtime-status`, uix: `${base}/uix/?r9r2-demo=1`,
        dashboard: `${base}/cc2?r9r2-demo=1`, cc2: `${base}/cc2?r9r2-demo=1`,
        presence: `${base}/s/idle_presence?r9r2-demo=1`, mobile: `${base}/mobile?r9r2-demo=1`,
        provenance: composition.snapshot().provenance, authorityRelevance: 'none',
        selfHealing: 'actual SelfHealingEngine with in-memory logging and fake ToolBus adapters' }));
    setTimeout(() => {
        composition.runAutonomousCycle(process.env.DAMAR_R9R2_SCENARIO || 'recover')
            .then(result => console.log(JSON.stringify({ type: 'CYCLE_RESULT', result: result.result, snapshot: result.snapshot })))
            .catch(error => { console.error(error.stack); process.exitCode = 1; });
    }, 100).unref?.();
}

function stop() {
    composition.stop();
    server.close(() => process.exit());
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
start().catch(error => { console.error(error.stack); composition.stop(); process.exitCode = 1; });
