const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const registry = require("../../src/mcp/productivity/registry");
const { createOAuthClient, createPkcePair, normalizeTokenResponse } = require("../../src/mcp/productivity/oauth");
const { ProductivityTokenStore } = require("../../src/mcp/productivity/tokenStore");
const { createStateStore } = require("../../src/mcp/productivity/stateStore");
const { createConnectService } = require("../../src/mcp/productivity/connectService");
const { riskOf } = require("../../src/core/safety/riskCatalog");
const { createSecretVault } = require("../../src/runtime/vault");
const { createMemorySecretStore } = require("../../src/runtime/vault/store");
const { DETERMINISTIC_TEST_ADAPTER } = require("../../src/runtime/vault/cipher");

/**
 * Suite MCP Produktivitas — kerangka.
 *
 * Yang dijaga: registry utuh & konsisten; pemetaan tier → riskCatalog
 * (write = destruktif di gerbang, read = tidak); kerangka OAuth
 * (PKCE, URL consent, tukar/refresh/revoke) dengan fetch mock;
 * tokenStore fail-closed + nilai rahasia tidak pernah bocor ke
 * status/berkas refs; alur connectService ujung-ke-ujung dengan
 * provider mock (tanpa akun asli).
 */

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "damar-mcpprod-"));
}

function testVault() {
    return createSecretVault({
        store: createMemorySecretStore(),
        cipher: DETERMINISTIC_TEST_ADAPTER
    });
}

function jsonRes(status, obj, headers = {}) {
    const text = typeof obj === "string" ? obj : JSON.stringify(obj);
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (n) => headers[n.toLowerCase()] ?? (n.toLowerCase() === "content-type" ? "application/json" : null) },
        json: async () => JSON.parse(text),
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

// ---- Registry -------------------------------------------------------

test("registry: 10 server, bidang wajib lengkap, nama tool unik", () => {
    assert.equal(registry.SERVERS.length, 10);
    const names = new Set();
    for (const s of registry.SERVERS) {
        assert.ok(s.id && s.displayName && s.description, `server ${s.id} kurang bidang`);
        assert.ok(["oauth2", "local", "none"].includes(s.authType), `authType ${s.id}`);
        if (s.authType === "oauth2") {
            assert.ok(registry.PROVIDER_BY_ID.has(s.provider), `provider ${s.id} harus terdaftar`);
        }
        assert.ok(s.tools.length > 0, `server ${s.id} tanpa tool`);
        for (const t of s.tools) {
            assert.ok(!names.has(t.name), `tool duplikat: ${t.name}`);
            names.add(t.name);
            assert.ok(["read", "write"].includes(t.tier));
            assert.equal(t.inputSchema.type, "object");
        }
    }
    assert.equal(registry.writeToolNames().length, 29);
});

test("registry: scope mengikuti layanan aktif (Google & Microsoft)", () => {
    const all = registry.scopesForServer("google-workspace");
    assert.ok(all.includes("https://www.googleapis.com/auth/gmail.modify"));
    assert.ok(all.includes("https://www.googleapis.com/auth/drive"));
    const gmailOnly = registry.scopesForServer("google-workspace", ["gmail"]);
    assert.ok(gmailOnly.includes("https://www.googleapis.com/auth/gmail.modify"));
    assert.ok(!gmailOnly.includes("https://www.googleapis.com/auth/drive"));
    const ms = registry.scopesForServer("microsoft-365", ["mail"]);
    assert.ok(ms.includes("Mail.Send") && ms.includes("offline_access"));
    assert.ok(!ms.includes("Files.ReadWrite"));
});

// ---- Pemetaan Authority Gate ----------------------------------------

test("riskCatalog: semua tool write suite destruktif, semua read tidak", () => {
    for (const s of registry.SERVERS) {
        for (const t of s.tools) {
            const bridged = `mcp__${s.id}__${t.name}`;
            assert.equal(riskOf(bridged), t.tier === "write",
                `${bridged} tier=${t.tier} tapi riskOf=${riskOf(bridged)}`);
        }
    }
});

// ---- Kerangka OAuth ---------------------------------------------------

test("oauth: PKCE S256 konsisten", () => {
    const { verifier, challenge } = createPkcePair();
    const expect = crypto.createHash("sha256").update(verifier).digest("base64")
        .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    assert.equal(challenge, expect);
    assert.ok(verifier.length >= 32);
});

test("oauth: URL consent membawa client, state, challenge, scope per provider", () => {
    const slack = createOAuthClient({ provider: registry.PROVIDER_BY_ID.get("slack"), fetch: mockFetch([]) });
    const url = new URL(slack.authorizeUrl({
        clientId: "cid", redirectUri: "http://127.0.0.1:3000/cb",
        state: "st", codeChallenge: "ch",
        scopes: registry.scopesForServer("slack")
    }));
    assert.equal(url.hostname, "slack.com");
    assert.equal(url.searchParams.get("client_id"), "cid");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    // Slack memakai pemisah koma.
    assert.equal(url.searchParams.get("scope"), "channels:read,channels:history,chat:write");

    const google = createOAuthClient({ provider: registry.PROVIDER_BY_ID.get("google"), fetch: mockFetch([]) });
    const gurl = new URL(google.authorizeUrl({
        clientId: "cid", redirectUri: "http://127.0.0.1:3000/cb",
        state: "st", codeChallenge: "ch", scopes: ["a", "b"]
    }));
    assert.equal(gurl.searchParams.get("access_type"), "offline");
    assert.equal(gurl.searchParams.get("scope"), "a b");
});

test("oauth: exchange body vs basic per provider; refresh mempertahankan refresh token lama", async () => {
    const fetchGoogle = mockFetch([
        ["https://oauth2.googleapis.com/token", (u, opts) => {
            const form = new URLSearchParams(opts.body);
            assert.equal(form.get("grant_type"), "authorization_code");
            assert.equal(form.get("code_verifier"), "verifier-x");
            assert.equal(form.get("client_secret"), "shh");
            return jsonRes(200, { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, scope: "a b" });
        }]
    ]);
    const google = createOAuthClient({ provider: registry.PROVIDER_BY_ID.get("google"), fetch: fetchGoogle, now: () => 1000 });
    const bundle = await google.exchangeCode({ code: "c", redirectUri: "http://127.0.0.1/cb", codeVerifier: "verifier-x", clientId: "cid", clientSecret: "shh" });
    assert.equal(bundle.accessToken, "at-1");
    assert.equal(bundle.expiresAt, 1000 + 3600 * 1000);
    assert.deepEqual(bundle.scopes, ["a", "b"]);

    const fetchNotion = mockFetch([
        ["https://api.notion.com/v1/oauth/token", (u, opts) => {
            assert.match(opts.headers.authorization, /^Basic /);
            const form = new URLSearchParams(opts.body);
            assert.equal(form.get("client_secret"), null, "basic auth: secret tidak di body");
            return jsonRes(200, { access_token: "ntn", workspace_name: "Ruang Kerja", workspace_id: "w1" });
        }]
    ]);
    const notion = createOAuthClient({ provider: registry.PROVIDER_BY_ID.get("notion"), fetch: fetchNotion, now: () => 5 });
    const nb = await notion.exchangeCode({ code: "c", redirectUri: "http://127.0.0.1/cb", codeVerifier: "v", clientId: "cid", clientSecret: "shh" });
    assert.equal(nb.account.workspace, "Ruang Kerja");
    assert.equal(nb.refreshToken, null);
    assert.equal(nb.expiresAt, null);

    const fetchRefresh = mockFetch([
        ["https://oauth2.googleapis.com/token", () => jsonRes(200, { access_token: "at-2", expires_in: 3600 })]
    ]);
    const google2 = createOAuthClient({ provider: registry.PROVIDER_BY_ID.get("google"), fetch: fetchRefresh, now: () => 2000 });
    const refreshed = await google2.refresh({ refreshToken: "rt-lama", clientId: "cid", clientSecret: "shh" });
    assert.equal(refreshed.accessToken, "at-2");
    assert.equal(refreshed.refreshToken, "rt-lama", "refresh token lama dipertahankan bila tak dikirim ulang");
});

test("oauth: respons token Slack ok:false ditolak; GitHub tanpa expiry diterima", () => {
    assert.throws(
        () => normalizeTokenResponse(registry.PROVIDER_BY_ID.get("slack"), { ok: false, error: "invalid_code" }, 0),
        /invalid_code/);
    const gh = normalizeTokenResponse(registry.PROVIDER_BY_ID.get("github"),
        { access_token: "gho_x", scope: "repo,read:user", token_type: "bearer" }, 42);
    assert.equal(gh.accessToken, "gho_x");
    assert.equal(gh.expiresAt, null);
    assert.deepEqual(gh.scopes, ["repo", "read:user"]);
});

// ---- tokenStore -------------------------------------------------------

test("tokenStore: fail-closed tanpa vault & dengan cipher tidak aman yang tak diakui", () => {
    const noVault = new ProductivityTokenStore({ vault: null });
    assert.equal(noVault.readiness().code, "VAULT_NOT_COMPOSED");
    assert.throws(
        () => noVault.setClientCredentials("google", { clientId: "a", clientSecret: "b" }),
        (e) => e.code === "VAULT_NOT_COMPOSED");

    const insecure = new ProductivityTokenStore({ vault: testVault() });
    assert.equal(insecure.readiness().code, "VAULT_CIPHER_NOT_SECURE");
    assert.throws(
        () => insecure.setTokens("google", { accessToken: "x" }),
        (e) => e.code === "VAULT_CIPHER_NOT_SECURE");
});

test("tokenStore: roundtrip vault; status & berkas refs bebas nilai rahasia", () => {
    const dir = tmpDir();
    const refsFile = path.join(dir, "refs.json");
    const store = new ProductivityTokenStore({
        vault: testVault(), refsFile, allowInsecureCipher: true
    });
    assert.equal(store.readiness().ready, true);

    store.setClientCredentials("google", { clientId: "cid-x", clientSecret: "SECRET-CLIENT" });
    store.setTokens("google", {
        accessToken: "SECRET-ACCESS", refreshToken: "SECRET-REFRESH",
        expiresAt: 9999, scopes: ["a"], account: { workspace: "WS" }, obtainedAt: 1
    });
    assert.deepEqual(store.getClientCredentials("google"), { clientId: "cid-x", clientSecret: "SECRET-CLIENT" });
    assert.equal(store.getTokens("google").accessToken, "SECRET-ACCESS");

    const status = store.status("google");
    assert.equal(status.connected, true);
    assert.equal(status.clientConfigured, true);
    const statusJson = JSON.stringify(status);
    assert.ok(!statusJson.includes("SECRET-ACCESS") && !statusJson.includes("SECRET-REFRESH")
        && !statusJson.includes("SECRET-CLIENT"), "status tidak boleh memuat nilai rahasia");

    const refsText = fs.readFileSync(refsFile, "utf8");
    assert.ok(refsText.includes("secretref:v1:"));
    assert.ok(!refsText.includes("SECRET-CLIENT") && !refsText.includes("SECRET-ACCESS"),
        "berkas refs hanya boleh memuat SecretRef");

    // Store baru di atas refs yang sama + vault yang sama menyelesaikan token.
    const store2 = new ProductivityTokenStore({ vault: store.vault, refsFile, allowInsecureCipher: true });
    assert.equal(store2.getTokens("google").refreshToken, "SECRET-REFRESH");

    store.clearAll("google");
    assert.equal(store.hasTokens("google"), false);
    assert.equal(store.hasClientCredentials("google"), false);
});

// ---- stateStore -------------------------------------------------------

test("stateStore: default aman, toggle layanan & grants persisten", () => {
    const dir = tmpDir();
    const file = path.join(dir, "state.json");
    const state = createStateStore({ file });
    assert.deepEqual(state.enabledServices("google-workspace", ["gmail", "drive", "calendar"]),
        ["gmail", "drive", "calendar"]);
    assert.deepEqual(state.filesystemGrants(), []);
    assert.deepEqual(state.blenderTarget(), { host: "127.0.0.1", port: 9876 });

    state.setServiceEnabled("google-workspace", "drive", false);
    assert.deepEqual(state.enabledServices("google-workspace", ["gmail", "drive", "calendar"]),
        ["gmail", "calendar"]);

    const grants = state.setFilesystemGrants([dir, dir, path.join(dir, "sub")]);
    assert.equal(grants.length, 2);
    const state2 = createStateStore({ file });
    assert.deepEqual(state2.filesystemGrants(), grants);
    assert.deepEqual(state2.enabledServices("google-workspace", ["gmail", "drive", "calendar"]),
        ["gmail", "calendar"]);
});

// ---- connectService: alur penuh dengan provider mock ------------------

test("connectService: simpan klien → consent → callback → terhubung → disconnect", async () => {
    const dir = tmpDir();
    const fetchMock = mockFetch([
        ["https://oauth2.googleapis.com/revoke", () => jsonRes(200, {})],
        ["https://oauth2.googleapis.com/token", (u, opts) => {
            const form = new URLSearchParams(opts.body);
            assert.equal(form.get("client_id"), "cid-g");
            return jsonRes(200, {
                access_token: "ya29.mock", refresh_token: "rt.mock",
                expires_in: 3600, scope: "https://www.googleapis.com/auth/gmail.modify"
            });
        }]
    ]);
    const tokenStore = new ProductivityTokenStore({
        vault: testVault(), refsFile: path.join(dir, "refs.json"), allowInsecureCipher: true
    });
    const state = createStateStore({ file: path.join(dir, "state.json") });
    const connect = createConnectService({ tokenStore, state, fetch: fetchMock, now: () => 100000 });

    // Belum ada klien → connect menolak dengan kode jujur.
    assert.throws(
        () => connect.startConnect("google-workspace", { redirectUri: "http://127.0.0.1:3000/api/v1/console/mcp/oauth/google/callback" }),
        (e) => e.code === "CLIENT_NOT_CONFIGURED");

    connect.saveClientCredentials("google-workspace", { clientId: "cid-g", clientSecret: "shh-g" });
    let st = connect.status();
    const g = st.servers.find(s => s.id === "google-workspace");
    assert.equal(g.connection.state, "disconnected");
    assert.equal(g.connection.clientConfigured, true);

    const { authorizeUrl, expiresInSec } = connect.startConnect("google-workspace", {
        redirectUri: "http://127.0.0.1:3000/api/v1/console/mcp/oauth/google/callback"
    });
    assert.equal(expiresInSec, 600);
    const url = new URL(authorizeUrl);
    assert.equal(url.hostname, "accounts.google.com");
    assert.equal(url.searchParams.get("client_id"), "cid-g");
    assert.ok(url.searchParams.get("scope").includes("gmail.modify"));
    const stateParam = url.searchParams.get("state");
    assert.ok(stateParam);

    // State salah → ditolak; state benar → token tersimpan.
    const bad = await connect.handleCallback("google", { code: "kode", state: "salah" });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "OAUTH_STATE_MISMATCH");
    const good = await connect.handleCallback("google", { code: "kode", state: stateParam });
    assert.equal(good.ok, true);
    assert.equal(good.serverId, "google-workspace");

    st = connect.status();
    const g2 = st.servers.find(s => s.id === "google-workspace");
    assert.equal(g2.connection.state, "connected");
    assert.ok(!JSON.stringify(st).includes("ya29.mock"), "status bebas token");
    assert.ok(!JSON.stringify(st).includes("shh-g"), "status bebas client secret");

    // Callback kedua dengan state yang sama → sekali pakai, ditolak.
    const replay = await connect.handleCallback("google", { code: "kode", state: stateParam });
    assert.equal(replay.ok, false);

    const disc = await connect.disconnect("google-workspace");
    assert.equal(disc.ok, true);
    assert.equal(disc.revoke.revoked, true);
    const g3 = connect.status().servers.find(s => s.id === "google-workspace");
    assert.equal(g3.connection.state, "disconnected");
    assert.equal(g3.connection.clientConfigured, true, "kredensial klien tetap ada agar reconnect satu klik");
});

test("connectService: layanan yang dimatikan keluar dari scope consent", async () => {
    const dir = tmpDir();
    const tokenStore = new ProductivityTokenStore({
        vault: testVault(), refsFile: null, allowInsecureCipher: true
    });
    const state = createStateStore({ file: path.join(dir, "state.json") });
    const connect = createConnectService({ tokenStore, state, fetch: mockFetch([]), now: () => 1 });
    connect.saveClientCredentials("google-workspace", { clientId: "cid", clientSecret: "shh" });
    connect.setServiceEnabled("google-workspace", "drive", false);
    const { authorizeUrl } = connect.startConnect("google-workspace", {
        redirectUri: "http://127.0.0.1:3000/api/v1/console/mcp/oauth/google/callback"
    });
    const scope = new URL(authorizeUrl).searchParams.get("scope");
    assert.ok(scope.includes("gmail.modify"));
    assert.ok(!scope.includes("auth/drive"), "scope Drive harus absen saat layanannya mati");
    assert.throws(() => connect.setServiceEnabled("google-workspace", "tidak-ada", true),
        (e) => e.code === "SERVICE_UNKNOWN");
});
