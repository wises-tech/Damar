"use strict";

// Child-process driver for the DP cross-process and crash tests (R2). Not a test
// file. Each invocation is an independent OS process that opens the SAME SQLite file
// through the real ACC SQLite store and the canonical store/domain code.
//
//   create    <db> <approval|notification> <tag> <count>  creates <count> records, acks ids
//   read      <db> <approval|notification> <limit>        enumerates via page(), prints ids
//   die-in-tx <db> <tag>                                  SIGKILL inside an open transaction
//   ack-lost  <db> <tag>                                  commits one create, exits before ack
//
// Approval records are created at the STORE boundary (makeApprovalStore): a domain
// create needs a live frozen-HC suspension and HC caps those at 512 per process.

const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
const Database = require(path.join(ROOT, "src/memory/db/Database"));
const { createSqliteAccStore } = require(path.join(ROOT, "src/cognition/persistence/AccStore"));
const { makeApprovalStore } = require(path.join(ROOT, "src/approval/store"));
const { createApprovalDomain } = require(path.join(ROOT, "src/approval"));
const { createNotificationDomain } = require(path.join(ROOT, "src/notification"));

const NOW = 1_800_000_000_000;
const BATCH = 25;

function approvalRecord(id, requirementRef) {
    return {
        approval_id: id, requirement_ref: requirementRef, continuation_ref: null,
        intent_id: "intent", intent_revision: 1, capability_id: "cap", grant_revision: 1,
        policy_id: "policy", policy_revision: 1, principal: "dp-owner", channel: "console",
        session_id: "session", scope: null, purpose: null, purpose_sensitivity: null,
        state: "PENDING", revision: 1, created_at: NOW, expires_at: NOW + 3_600_000,
        decision_at: null, decided_by: null, authority_result: "PENDING", verification_result: "UNKNOWN",
        source_ref: null, risk: null, effect: null, stale_reason: null, last_idempotency_key: null
    };
}

async function openStore(dbFile) {
    const database = new Database(dbFile);
    await database.open();
    return { database, acc: createSqliteAccStore(database) };
}

async function createMany({ acc, kind, tag, count }) {
    const approvals = makeApprovalStore(acc);
    const notes = createNotificationDomain({ acc, clock: () => NOW });
    const one = async (i) => {
        if (kind === "approval") {
            const id = `apr-${tag}-${i}`;
            const r = await approvals.createIfAbsent(approvalRecord(id, `req-${tag}-${i}`));
            return r.created ? r.id : null;
        }
        const n = await notes.emitSource({
            sourceType: "approval", sourceId: `apr-${tag}-${i}`, sourceOccurrenceId: `occ-${tag}-${i}`, sourceOccurrenceSequence: 1,
            occurredAt: NOW, event: "pending"
        });
        return n ? n.notification_id : null;
    };
    const ids = [];
    for (let start = 0; start < count; start += BATCH) {
        const batch = [];
        for (let i = start; i < Math.min(count, start + BATCH); i += 1) batch.push(one(i));
        for (const id of await Promise.all(batch)) if (id) ids.push(id);
    }
    return ids;
}

// Full discovery traversal through the PUBLIC page() API, following nextCursor.
async function enumerate(pageFn, limit) {
    const ids = [];
    let cursor = null;
    for (let guard = 0; guard < 1_000_000; guard += 1) {
        const r = await pageFn({ limit, cursor });
        for (const item of r.items) ids.push(item.approval_id ?? item.notification_id);
        cursor = r.nextCursor;
        if (!cursor) return ids;
    }
    throw new Error("pagination did not terminate");
}

async function main([mode, dbFile, a, b, c]) {
    const { acc } = await openStore(dbFile);
    if (mode === "create") {
        const ids = await createMany({ acc, kind: a, tag: b, count: Number(c) });
        return JSON.stringify({ attempts: Number(c), created: ids.length, ids });
    } else if (mode === "read") {
        const limit = Number(b);
        const ids = a === "approval"
            ? await enumerate((o) => createApprovalDomain({ store: makeApprovalStore(acc) }).page(o), limit)
            : await enumerate((o) => createNotificationDomain({ acc }).page(o), limit);
        return JSON.stringify({ ids });
    } else if (mode === "die-in-tx") {
        // Index entry and record are written inside the transaction; the process is
        // killed before COMMIT. Nothing from this transaction may survive.
        const crashing = {
            ...acc,
            transact: (work) => acc.transact((tx) => work({
                getKv: (k) => tx.getKv(k),
                putKv: async (k, v) => {
                    await tx.putKv(k, v);
                    if (k.startsWith("approval:rec:")) process.kill(process.pid, "SIGKILL");
                }
            }))
        };
        await makeApprovalStore(crashing).createIfAbsent(approvalRecord(`apr-${a}-crash`, `req-${a}-crash`));
        throw new Error("UNREACHABLE: process should have been killed");
    } else if (mode === "ack-lost") {
        // The create commits; the process exits before reporting it to the parent.
        await makeApprovalStore(acc).createIfAbsent(approvalRecord(`apr-${a}-lost`, `req-${a}-lost`));
        process.exit(0);
    } else {
        throw new Error(`unknown mode ${mode}`);
    }
}

module.exports = { approvalRecord, openStore, createMany, enumerate, NOW };

if (require.main === module) {
    // Flush stdout before exiting: pipe writes are asynchronous on Windows.
    main(process.argv.slice(2)).then((payload) => {
        if (payload === undefined) process.exit(0);
        process.stdout.write(payload, () => process.exit(0));
    }, (error) => {
        process.stderr.write(`${error && error.stack ? error.stack : error}\n`, () => process.exit(1));
    });
}
