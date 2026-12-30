const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const { ProductivityTokenStore } = require("../../src/mcp/productivity/tokenStore");
const { createStateStore } = require("../../src/mcp/productivity/stateStore");
const { handleMessage } = require("../../src/mcp/productivity/serverRuntime");
const { createSecretVault } = require("../../src/runtime/vault");
const { createMemorySecretStore } = require("../../src/runtime/vault/store");
const { DETERMINISTIC_TEST_ADAPTER } = require("../../src/runtime/vault/cipher");

const googleServer = require("../../src/mcp/productivity/servers/google");
const microsoftServer = require("../../src/mcp/productivity/servers/microsoft");
const notionServer = require("../../src/mcp/productivity/servers/notion");
const slackServer = require("../../src/mcp/productivity/servers/slack");
const githubServer = require("../../src/mcp/productivity/servers/github");
const spotifyServer = require("../../src/mcp/productivity/servers/spotify");
const todoistServer = require("../../src/mcp/productivity/servers/todoist");
const filesystemServer = require("../../src/mcp/productivity/servers/filesystem");
const webServer = require("../../src/mcp/productivity/servers/web");
const blenderServer = require("../../src/mcp/productivity/servers/blender");

/**
 * Suite MCP Produktivitas — server.
 *
 * Setiap server diuji dengan transport mock (fetch API provider /
 * socket Blender) dan token fixture di vault memori — tidak ada akun
 * asli, tidak ada jaringan. Server filesystem diuji di folder temp
 * nyata; integrasi stdio memakai McpClient Damar sendiri terhadap
 * proses server asli.
 */

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "damar-mcpprod-srv-"));
}

function jsonRes(status, obj, headers = {}) {
    const text = typeof obj === "string" ? obj : JSON.stringify(obj ?? "");
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (n) => headers[n.toLowerCase()] ?? (n.toLowerCase() === "content-type" ? "application/json" : null) },
        json: async () => (text ? JSON.parse(text) : null),
        text: async () => text,
        arrayBuffer: async () => Buffer.from(text)
    };
}

function mockFetch(routes) {
    const calls = [];
    const fn = async (url, opts = {}) => {
        const u = String(url);
        calls.push({ url: u, method: opts.method || "GET", headers: opts.headers || {}, body: opts.body });
        for (const [prefix, handler] of routes) {
            if (u.startsWith(prefix)) return handler(u, opts);
        }
        return jsonRes(404, { error: { message: "no mock route: " + u } });
    };
    fn.calls = calls;
    return fn;
}

/** tokenStore berisi token fixture untuk provider yang diminta. */
function connectedTokenStore(providerIds) {
    const vault = createSecretVault({ store: createMemorySecretStore(), cipher: DETERMINISTIC_TEST_ADAPTER });
    const store = new ProductivityTokenStore({ vault, refsFile: null, allowInsecureCipher: true });
    for (const p of providerIds) {
        store.setClientCredentials(p, { clientId: "cid", clientSecret: "shh" });
        store.setTokens(p, {
            accessToken: "tok-fixture", refreshToken: "rt-fixture",
            expiresAt: Date.now() + 3600_000, scopes: [], account: {}, obtainedAt: Date.now()
        });
    }
    return store;
}

function freshState(dir) {
    return createStateStore({ file: path.join(dir, "state.json") });
}

// ---- Google -----------------------------------------------------------

test("google: belum connect → NOT_CONNECTED; sesudahnya list/send jalan di mock API", async () => {
    const dir = tmpDir();
    const emptyStore = new ProductivityTokenStore({
        vault: createSecretVault({ store: createMemorySecretStore(), cipher: DETERMINISTIC_TEST_ADAPTER }),
        refsFile: null, allowInsecureCipher: true
    });
    const fetchMock = mockFetch([
        ["https://gmail.googleapis.com/gmail/v1/users/me/messages/send", () => jsonRes(200, { id: "m-baru", threadId: "t1" })],
        ["https://gmail.googleapis.com/gmail/v1/users/me/messages/m1", () => jsonRes(200, {
            id: "m1", snippet: "halo dunia",
            payload: { headers: [
                { name: "From", value: "pengirim@contoh.id" },
                { name: "Subject", value: "Halo" },
                { name: "Date", value: "Thu, 26 Nov 2026 08:00:00 +0700" }
            ] }
        })],
        ["https://gmail.googleapis.com/gmail/v1/users/me/messages", () => jsonRes(200, { messages: [{ id: "m1" }], resultSizeEstimate: 1 })],
        ["https://www.googleapis.com/drive/v3/files", () => jsonRes(200, { files: [{ id: "f1", name: "catatan.txt" }] })],
        ["https://www.googleapis.com/calendar/v3/calendars/primary/events", (u, opts) =>
            opts.method === "POST" ? jsonRes(200, { id: "e1", htmlLink: "https://calendar.google.com/e1" })
                                    : jsonRes(200, { items: [{ id: "e0", summary: "Rapat", start: { dateTime: "2026-11-27T09:00:00+07:00" }, end: { dateTime: "2026-11-27T10:00:00+07:00" } }] })]
    ]);

    const anon = googleServer.createServer({ tokenStore: emptyStore, state: freshState(dir), fetch: fetchMock });
    await assert.rejects(() => anon.callTool("gmail_list_messages", {}), (e) => e.code === "NOT_CONNECTED");

    const srv = googleServer.createServer({ tokenStore: connectedTokenStore(["google"]), state: freshState(dir), fetch: fetchMock });
    const list = await srv.callTool("gmail_list_messages", {});
    assert.equal(list.messages[0].subject, "Halo");
    assert.equal(list.messages[0].from, "pengirim@contoh.id");
    const sent = await srv.callTool("gmail_send_message", { to: "tujuan@contoh.id", subject: "Tes", body: "Isi" });
    assert.equal(sent.sent, true);
    const sendCall = fetchMock.calls.find(c => c.url.includes("/messages/send"));
    assert.equal(sendCall.headers.authorization, "Bearer tok-fixture");
    const files = await srv.callTool("drive_list_files", {});
    assert.equal(files.files[0].name, "catatan.txt");
    const events = await srv.callTool("calendar_list_events", {});
    assert.equal(events.events[0].summary, "Rapat");
    const created = await srv.callTool("calendar_create_event", { summary: "Baru", start: "2026-11-28T09:00:00+07:00", end: "2026-11-28T10:00:00+07:00" });
    assert.equal(created.created, true);
});

test("google: token kedaluwarsa disegarkan otomatis lewat refresh_token", async () => {
    const dir = tmpDir();
    const vault = createSecretVault({ store: createMemorySecretStore(), cipher: DETERMINISTIC_TEST_ADAPTER });
    const store = new ProductivityTokenStore({ vault, refsFile: null, allowInsecureCipher: true });
    store.setClientCredentials("google", { clientId: "cid", clientSecret: "shh" });
    store.setTokens("google", {
        accessToken: "tok-lama", refreshToken: "rt-fixture",
        expiresAt: Date.now() - 1000, scopes: [], account: {}, obtainedAt: Date.now() - 7200_000
    });
    const fetchMock = mockFetch([
        ["https://oauth2.googleapis.com/token", (u, opts) => {
            const form = new URLSearchParams(opts.body);
            assert.equal(form.get("grant_type"), "refresh_token");
            return jsonRes(200, { access_token: "tok-baru", expires_in: 3600 });
        }],
        ["https://www.googleapis.com/drive/v3/files", (u, opts) => {
            assert.equal(opts.headers.authorization, "Bearer tok-baru");
            return jsonRes(200, { files: [] });
        }]
    ]);
    const srv = googleServer.createServer({ tokenStore: store, state: freshState(dir), fetch: fetchMock });
    await srv.callTool("drive_list_files", {});
    assert.equal(store.getTokens("google").accessToken, "tok-baru");
    assert.equal(store.getTokens("google").refreshToken, "rt-fixture");
});

test("google: layanan mati tidak diekspos sebagai tool", async () => {
    const dir = tmpDir();
    const state = freshState(dir);
    state.setServiceEnabled("google-workspace", "drive", false);
    const srv = googleServer.createServer({ tokenStore: connectedTokenStore(["google"]), state, fetch: mockFetch([]) });
    const names = srv.tools.map(t => t.name);
    assert.ok(names.includes("gmail_list_messages"));
    assert.ok(!names.some(n => n.startsWith("drive_")), "tool Drive harus absen");
});

// ---- Microsoft / Notion / Slack / GitHub / Spotify / Todoist ----------

test("microsoft: list mail + kirim + acara lewat mock Graph", async () => {
    const dir = tmpDir();
    const fetchMock = mockFetch([
        ["https://graph.microsoft.com/v1.0/me/sendMail", () => jsonRes(202, "")],
        ["https://graph.microsoft.com/v1.0/me/messages", () => jsonRes(200, {
            value: [{ id: "x1", subject: "Halo MS", from: { emailAddress: { address: "a@contoh.id" } }, receivedDateTime: "2026-11-26T01:00:00Z", bodyPreview: "isi" }]
        })],
        ["https://graph.microsoft.com/v1.0/me/events", (u, opts) =>
            opts.method === "POST" ? jsonRes(201, { id: "ev1" }) : jsonRes(200, { value: [] })]
    ]);
    const srv = microsoftServer.createServer({ tokenStore: connectedTokenStore(["microsoft"]), state: freshState(dir), fetch: fetchMock });
    const list = await srv.callTool("outlook_list_messages", {});
    assert.equal(list.messages[0].subject, "Halo MS");
    const sent = await srv.callTool("outlook_send_message", { to: "b@contoh.id", subject: "S", body: "B" });
    assert.equal(sent.sent, true);
    const ev = await srv.callTool("ms_calendar_create_event", { subject: "Rapat", start: "2026-11-27T02:00:00", end: "2026-11-27T03:00:00" });
    assert.equal(ev.created, true);
});

test("notion: search + buat halaman + append lewat mock API", async () => {
    const fetchMock = mockFetch([
        ["https://api.notion.com/v1/pages", (u, opts) => {
            assert.equal(opts.headers["notion-version"], "2022-06-28");
            return jsonRes(200, { id: "pg2", object: "page", url: "https://notion.so/pg2", properties: {} });
        }],
        ["https://api.notion.com/v1/search", () => jsonRes(200, {
            results: [{ id: "pg1", object: "page", url: "https://notion.so/pg1", properties: { title: { title: [{ plain_text: "Catatan" }] } } }]
        })],
        ["https://api.notion.com/v1/blocks/pg1/children", () => jsonRes(200, { results: [{ id: "b1" }] })]
    ]);
    const srv = notionServer.createServer({ tokenStore: connectedTokenStore(["notion"]), fetch: fetchMock });
    const found = await srv.callTool("notion_search", { query: "catatan" });
    assert.equal(found.results[0].title, "Catatan");
    const created = await srv.callTool("notion_create_page", { parentPageId: "root", title: "Baru" });
    assert.equal(created.created, true);
    const appended = await srv.callTool("notion_append_text", { blockId: "pg1", text: "Halo" });
    assert.equal(appended.appended, true);
});

test("slack: list channel + post; ok:false menjadi error jujur", async () => {
    const fetchMock = mockFetch([
        ["https://slack.com/api/conversations.list", () => jsonRes(200, { ok: true, channels: [{ id: "C1", name: "umum", is_member: true }] })],
        ["https://slack.com/api/chat.postMessage", () => jsonRes(200, { ok: true, ts: "1700.1", channel: "C1" })],
        ["https://slack.com/api/conversations.history", () => jsonRes(200, { ok: false, error: "not_in_channel" })]
    ]);
    const srv = slackServer.createServer({ tokenStore: connectedTokenStore(["slack"]), fetch: fetchMock });
    const channels = await srv.callTool("slack_list_channels", {});
    assert.equal(channels.channels[0].name, "umum");
    const posted = await srv.callTool("slack_post_message", { channel: "C1", text: "Halo" });
    assert.equal(posted.posted, true);
    await assert.rejects(() => srv.callTool("slack_get_history", { channel: "C9" }), /not_in_channel/);
});

test("github: list repo + buat issue/komentar lewat mock API", async () => {
    const fetchMock = mockFetch([
        ["https://api.github.com/repos/contoh/repo/issues/3/comments", () => jsonRes(201, { id: 99, html_url: "https://github.com/contoh/repo/issues/3#issuecomment-99" })],
        ["https://api.github.com/repos/contoh/repo/issues", () => jsonRes(201, { number: 3, title: "Bug", state: "open", user: { login: "penguji" }, html_url: "https://github.com/contoh/repo/issues/3" })],
        ["https://api.github.com/user/repos", () => jsonRes(200, [{ full_name: "contoh/repo", private: false, html_url: "https://github.com/contoh/repo", updated_at: "2026-11-26T00:00:00Z" }])]
    ]);
    const srv = githubServer.createServer({ tokenStore: connectedTokenStore(["github"]), fetch: fetchMock });
    const repos = await srv.callTool("github_list_repos", {});
    assert.equal(repos.repos[0].fullName, "contoh/repo");
    const issue = await srv.callTool("github_create_issue", { owner: "contoh", repo: "repo", title: "Bug" });
    assert.equal(issue.issue.number, 3);
    const comment = await srv.callTool("github_create_comment", { owner: "contoh", repo: "repo", number: 3, body: "Setuju" });
    assert.equal(comment.created, true);
});

test("spotify: status pemutaran + kontrol 204 + playlist", async () => {
    const res204 = { ok: true, status: 204, headers: { get: () => null }, text: async () => "", json: async () => null, arrayBuffer: async () => Buffer.alloc(0) };
    const fetchMock = mockFetch([
        ["https://api.spotify.com/v1/me/player/play", () => res204],
        ["https://api.spotify.com/v1/me/player", () => jsonRes(200, {
            is_playing: true, progress_ms: 42000,
            item: { name: "Lagu Uji", artists: [{ name: "Artis" }], album: { name: "Album" } },
            device: { name: "PC" }
        })],
        ["https://api.spotify.com/v1/me/playlists", () => jsonRes(200, { items: [{ id: "pl1", name: "Fokus", tracks: { total: 12 }, external_urls: { spotify: "https://open.spotify.com/pl1" } }] })]
    ]);
    const srv = spotifyServer.createServer({ tokenStore: connectedTokenStore(["spotify"]), fetch: fetchMock });
    const playback = await srv.callTool("spotify_get_playback", {});
    assert.equal(playback.playing, true);
    assert.equal(playback.track.name, "Lagu Uji");
    const played = await srv.callTool("spotify_play", {});
    assert.equal(played.playing, true);
    const playlists = await srv.callTool("spotify_list_playlists", {});
    assert.equal(playlists.playlists[0].name, "Fokus");
});

test("todoist: list + buat + selesaikan lewat mock API", async () => {
    const fetchMock = mockFetch([
        ["https://api.todoist.com/api/v1/tasks/9/close", () => jsonRes(204, "")],
        ["https://api.todoist.com/api/v1/tasks", (u, opts) =>
            opts.method === "POST"
                ? jsonRes(200, { id: "9", content: "Tugas baru" })
                : jsonRes(200, [{ id: "1", content: "Beli susu", priority: 1 }])]
    ]);
    const srv = todoistServer.createServer({ tokenStore: connectedTokenStore(["todoist"]), fetch: fetchMock });
    const list = await srv.callTool("todoist_list_tasks", {});
    assert.equal(list.tasks[0].content, "Beli susu");
    const created = await srv.callTool("todoist_create_task", { content: "Tugas baru" });
    assert.equal(created.task.id, "9");
    const done = await srv.callTool("todoist_complete_task", { id: "9" });
    assert.equal(done.completed, true);
});

// ---- Filesystem ---------------------------------------------------------

test("filesystem: grant menegakkan batas folder (termasuk traversal & symlink keluar)", async () => {
    const dir = tmpDir();
    const grantDir = path.join(dir, "diberikan");
    const outsideDir = path.join(dir, "di-luar");
    fs.mkdirSync(grantDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(grantDir, "halo.txt"), "isi halo");
    fs.writeFileSync(path.join(outsideDir, "rahasia.txt"), "jangan dibaca");

    const state = freshState(dir);
    state.setFilesystemGrants([grantDir]);
    const srv = filesystemServer.createServer({ state });

    const list = await srv.callTool("fs_list_dir", { path: grantDir });
    assert.deepEqual(list.entries.map(e => e.name), ["halo.txt"]);
    const read = await srv.callTool("fs_read_text", { path: path.join(grantDir, "halo.txt") });
    assert.equal(read.content, "isi halo");

    const written = await srv.callTool("fs_write_text", { path: path.join(grantDir, "baru", "a.txt"), content: "baru" });
    assert.equal(written.written, true);
    assert.equal(fs.readFileSync(path.join(grantDir, "baru", "a.txt"), "utf8"), "baru");

    await assert.rejects(() => srv.callTool("fs_read_text", { path: path.join(outsideDir, "rahasia.txt") }),
        (e) => e.code === "PATH_NOT_GRANTED");
    await assert.rejects(() => srv.callTool("fs_read_text", { path: path.join(grantDir, "..", "di-luar", "rahasia.txt") }),
        (e) => e.code === "PATH_NOT_GRANTED");
    await assert.rejects(() => srv.callTool("fs_delete_path", { path: grantDir }),
        (e) => e.code === "PATH_PROTECTED");

    // Symlink di dalam grant yang menunjuk keluar tetap ditolak.
    let symlinkMade = true;
    try { fs.symlinkSync(outsideDir, path.join(grantDir, "pintasan"), "junction"); }
    catch { symlinkMade = false; }
    if (symlinkMade) {
        await assert.rejects(
            () => srv.callTool("fs_read_text", { path: path.join(grantDir, "pintasan", "rahasia.txt") }),
            (e) => e.code === "PATH_NOT_GRANTED");
    }
});

// ---- Web ----------------------------------------------------------------

test("web: fetch mengekstrak teks; SSRF privat ditolak; search mem-parse hasil", async () => {
    const html = "<html><head><style>x{}</style><script>jahat()</script></head>"
        + "<body><h1>Judul</h1><p>Isi <b>penting</b> halaman.</p></body></html>";
    const ddg = '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fcontoh.id%2Fartikel">Artikel Contoh</a>'
        + '<a class="result__snippet">Cuplikan artikel.</a>';
    const fetchMock = mockFetch([
        ["https://html.duckduckgo.com/html/", () => jsonRes(200, ddg, { "content-type": "text/html" })],
        ["https://contoh.id/halaman", () => jsonRes(200, html, { "content-type": "text/html" })]
    ]);
    const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
    const srv = webServer.createServer({ fetch: fetchMock, lookup: publicLookup });

    const page = await srv.callTool("web_fetch", { url: "https://contoh.id/halaman" });
    assert.match(page.text, /Judul/);
    assert.match(page.text, /Isi penting halaman\./);
    assert.ok(!page.text.includes("jahat()"));

    await assert.rejects(() => srv.callTool("web_fetch", { url: "http://127.0.0.1:8080/admin" }),
        (e) => e.code === "URL_HOST_BLOCKED");
    await assert.rejects(() => srv.callTool("web_fetch", { url: "http://192.168.1.10/" }),
        (e) => e.code === "URL_HOST_BLOCKED");
    await assert.rejects(() => srv.callTool("web_fetch", { url: "file:///etc/passwd" }),
        (e) => e.code === "URL_SCHEME_BLOCKED");
    const privateLookup = async () => [{ address: "10.0.0.5", family: 4 }];
    const srv2 = webServer.createServer({ fetch: fetchMock, lookup: privateLookup });
    await assert.rejects(() => srv2.callTool("web_fetch", { url: "https://contoh.id/halaman" }),
        (e) => e.code === "URL_HOST_BLOCKED");

    const search = await srv.callTool("web_search", { query: "damar" });
    assert.equal(search.results[0].title, "Artikel Contoh");
    assert.equal(search.results[0].url, "https://contoh.id/artikel");
});

// ---- Blender (mock socket) ----------------------------------------------

test("blender: bridge bicara protokol addon lewat socket mock", async () => {
    const received = [];
    const server = net.createServer((socket) => {
        let buf = "";
        socket.on("data", (chunk) => {
            buf += chunk.toString("utf8");
            const nl = buf.indexOf("\n");
            if (nl < 0) return;
            const msg = JSON.parse(buf.slice(0, nl));
            received.push(msg);
            const results = {
                get_scene_info: { scene: "Scene", objects: 3, camera: "Camera", render_engine: "BLENDER_EEVEE", frame_current: 1, frame_start: 1, frame_end: 250, resolution: [1920, 1080] },
                set_object_transform: { name: msg.params.name, type: "MESH", location: msg.params.location, rotation_euler: [0, 0, 0], scale: [1, 1, 1], visible: true }
            };
            socket.write(JSON.stringify({ status: "ok", result: results[msg.type] ?? {} }) + "\n");
        });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
        const bridge = blenderServer.createBridge({ host: "127.0.0.1", port, timeoutMs: 3000 });
        const srv = blenderServer.createServer({ bridge });
        const info = await srv.callTool("blender_get_scene_info", {});
        assert.equal(info.scene, "Scene");
        assert.equal(info.objects, 3);
        const moved = await srv.callTool("blender_set_object_transform", { name: "Cube", location: [1, 2, 3] });
        assert.deepEqual(moved.location, [1, 2, 3]);
        assert.equal(received[1].type, "set_object_transform");
        const health = await srv.health();
        assert.equal(health.ok, true);
    } finally {
        server.close();
    }

    const dead = blenderServer.createServer({ bridge: blenderServer.createBridge({ host: "127.0.0.1", port: 1, timeoutMs: 1000 }) });
    await assert.rejects(() => dead.callTool("blender_get_scene_info", {}), (e) => e.code === "BLENDER_UNREACHABLE");
});

// ---- Runtime stdio + bridging McpClient Damar ----------------------------

test("runtime: handleMessage initialize/tools/list/tools/call sesuai protokol MCP", async () => {
    const dir = tmpDir();
    const state = freshState(dir);
    state.setFilesystemGrants([dir]);
    fs.writeFileSync(path.join(dir, "satu.txt"), "satu");
    const srv = filesystemServer.createServer({ state });

    const init = await handleMessage(srv, { jsonrpc: "2.0", id: 1, method: "initialize" });
    assert.equal(init.result.protocolVersion, "2024-11-05");
    assert.equal(init.result.serverInfo.name, "filesystem");
    const list = await handleMessage(srv, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.ok(list.result.tools.some(t => t.name === "fs_list_dir"));
    const call = await handleMessage(srv, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fs_list_dir", arguments: { path: dir } } });
    assert.match(call.result.content[0].text, /satu\.txt/);
    const unknown = await handleMessage(srv, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "tidak_ada", arguments: {} } });
    assert.equal(unknown.error.code, -32602);
});

test("integrasi: McpClient Damar menjembatani server filesystem asli lewat stdio", async () => {
    const dir = tmpDir();
    const grantDir = path.join(dir, "grant");
    fs.mkdirSync(grantDir, { recursive: true });
    fs.writeFileSync(path.join(grantDir, "tanda.txt"), "tanda integrasi");
    const stateFile = path.join(dir, "state.json");
    const state = createStateStore({ file: stateFile });
    state.setFilesystemGrants([grantDir]);

    const { McpClient } = require("../../src/mcp/mcpClient");
    const client = new McpClient({
        id: "filesystem",
        command: process.execPath,
        args: [path.join(__dirname, "..", "..", "scripts", "mcp-productivity-server.js"), "filesystem"],
        env: {
            DAMAR_MCP_PRODUCTIVITY_STATE: stateFile,
            DAMAR_MCP_PRODUCTIVITY_DIR: path.join(dir, "data")
        },
        spawnProcess: (cmd, args, opts) => spawn(cmd, args, opts)
    });
    try {
        const tools = await client.start();
        assert.ok(tools.some(t => t.name === "fs_list_dir"));
        const bridged = client.bridge();
        assert.ok(bridged.some(t => t.name === "mcp__filesystem__fs_list_dir"));
        const out = await client.callTool("fs_list_dir", { path: grantDir });
        assert.match(String(out), /tanda\.txt/);
    } finally {
        await client.stop();
    }
});
