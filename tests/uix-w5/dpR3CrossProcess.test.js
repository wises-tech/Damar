"use strict";

// DP R3 domain-level cross-process Approval evidence. Two OS processes each run 400 live
// Approval-domain creates (below the HC cap of 512/process) against one SQLite file. Every
// approval must be discoverable through the public page() API, with no loss and no duplicate.

const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Database = require("../../src/memory/db/Database");
const migrate = require("../../src/memory/db/migrate");
const { createSqliteAccStore } = require("../../src/cognition/persistence/AccStore");
const { createApprovalDomain } = require("../../src/approval");

const WORKER = path.join(__dirname, "fixtures", "dpDomainWorker.js");
const PER_PROCESS = 400;
const PROCESSES = 2;

function runWorker(dbFile, tag) {
    return new Promise((resolve, reject) => {
        const child = cp.spawn(process.execPath, [WORKER, dbFile, tag, String(PER_PROCESS)], { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk) => { out += chunk; });
        child.stderr.on("data", (chunk) => { err += chunk; });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code !== 0) return reject(new Error(`worker ${tag} exit ${code}: ${err.slice(0, 400)}`));
            resolve(JSON.parse(out));
        });
    });
}

test("R3 domain-level cross-process Approval: 2 processes x 400 live creates, 0 lost, 0 duplicate, all discoverable", { timeout: 600_000 }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-r3-xproc-"));
    const dbFile = path.join(dir, "xproc.sqlite");
    // Schema is created once here; concurrent first-time migrations race on schema_migrations.
    const setup = new Database(dbFile);
    await setup.open();
    await migrate(setup);
    await setup.close();

    const created = (await Promise.all(
        Array.from({ length: PROCESSES }, (_, i) => runWorker(dbFile, `p${i}`))
    )).flat();

    assert.equal(created.length, PER_PROCESS * PROCESSES, "every process reported every create");
    assert.equal(new Set(created).size, created.length, "DOMAIN_LEVEL_CROSS_PROCESS_APPROVAL_DUPLICATES = 0 (creates)");

    const database = new Database(dbFile);
    await database.open();
    t.after(async () => {
        await database.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const domain = createApprovalDomain({ acc: createSqliteAccStore(database) });
    const discovered = new Map();
    let cursor = null;
    do {
        const page = await domain.page({ limit: 97, cursor });
        for (const item of page.items) discovered.set(item.approval_id, (discovered.get(item.approval_id) ?? 0) + 1);
        cursor = page.nextCursor;
    } while (cursor);

    const lost = created.filter((id) => !discovered.has(id)).length;
    const duplicates = [...discovered.values()].filter((n) => n > 1).length;
    assert.equal(lost, 0, "DOMAIN_LEVEL_CROSS_PROCESS_APPROVAL_LOST = 0");
    assert.equal(duplicates, 0, "DOMAIN_LEVEL_CROSS_PROCESS_APPROVAL_DUPLICATES = 0 (discovery)");
    assert.equal(discovered.size, PER_PROCESS * PROCESSES);
});
