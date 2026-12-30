"use strict";

// Child-process driver for the R3 domain-level cross-process Approval evidence. Not a test
// file. Each invocation is an independent OS process that runs the REAL Approval domain over
// the SAME SQLite file. Every create goes through a live frozen-HC suspension via the DP harness,
// so this is domain-level evidence, not store-level. Count must stay below the HC cap of 512/process.
//
//   create <db> <tag> <count>   prints the approval ids created by this process as JSON

const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
const Database = require(path.join(ROOT, "src/memory/db/Database"));
const migrate = require(path.join(ROOT, "src/memory/db/migrate"));
const { createSqliteAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
const h = require("../dpHarness");

(async () => {
    const [dbFile, tag, countText] = process.argv.slice(2);
    const count = Number(countText);
    await h.setup();
    const database = new Database(dbFile);
    await database.open();
    await migrate(database);
    const domain = h.newApprovalDomain(createSqliteAccStore(database));
    const ids = [];
    for (let i = 0; i < count; i += 1) {
        const suspension = await h.mintRequirement(`purpose ${tag} ${i}`);
        const view = await domain.createFromSuspension(suspension, { purposeSensitivity: "NORMAL" });
        ids.push(view.approval_id);
    }
    await database.close();
    process.stdout.write(JSON.stringify(ids));
})().catch((error) => {
    process.stderr.write(String(error?.stack ?? error));
    process.exit(1);
});
