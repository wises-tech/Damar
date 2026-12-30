"use strict";

// DP-L4..L5 — canonical Surface Notification Domain. Standalone: notifications
// are surface-independent and carry NO authority, so no authority fabric is
// needed. Source identity stays separate from notification identity; dismissal
// mutates only the notification; dedup is deterministic; salience is not
// authority; a notification executes nothing.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryAccStore } = require("../../src/cognition");
const { createNotificationDomain } = require("../../src/notification");

function dom(acc = createMemoryAccStore(), opts = {}) { return { acc, nd: createNotificationDomain({ acc, ...opts }) }; }

test("N1/N2/N3 canonical creation with a stable id and a stable source reference", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-1", event: "pending" });
    assert.ok(n.notification_id.startsWith("ntf-"));
    assert.equal(n.state, "ACTIVE");
    assert.deepEqual(n.source_ref, { entity_type: "approval", entity_id: "apr-1" });
    assert.equal((await nd.get(n.notification_id)).notification_id, n.notification_id);
});

test("N4/N5/N6 source identity is never collapsed into notification identity", async () => {
    const { nd } = dom();
    const a = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-9", event: "pending" });
    const d = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "security_incident", sourceId: "inc-9", event: "confirmed" });
    const m = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: "mis-9", event: "failed" });
    assert.notEqual(a.notification_id, "apr-9");
    assert.notEqual(d.notification_id, "inc-9");
    assert.notEqual(m.notification_id, "mis-9");
    assert.equal(a.source_ref.entity_id, "apr-9");
    assert.equal(d.source_ref.entity_id, "inc-9");
    assert.equal(m.source_ref.entity_id, "mis-9");
});

test("N7 repeated identical source events deduplicate (coalesce, no flood)", async () => {
    const { nd } = dom();
    const a = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: "mis-7", event: "progress" });
    const b = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: "mis-7", event: "progress" });
    assert.equal(a.notification_id, b.notification_id);
    assert.equal(b.coalesce_count, 2);
    assert.equal((await nd.list()).length, 1);
});

test("N8 a meaningful severity change updates salience on the same notification (not collapsed, not a new flood)", async () => {
    const { nd } = dom();
    const low = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "device", sourceId: "dev-8", event: "status", severity: "low" });
    assert.equal(low.urgency, "AMBIENT");
    const high = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "device", sourceId: "dev-8", event: "error", severity: "high" });
    assert.notEqual(high.notification_id, low.notification_id, "a distinct semantic event is a distinct notification");
    const again = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "device", sourceId: "dev-8", event: "error", severity: "critical" });
    assert.equal(again.notification_id, high.notification_id, "same event escalates in place");
    assert.equal(again.urgency, "INTERRUPTIVE");
    assert.ok(again.revision > high.revision);
});

test("N9/N10/N11 read != acknowledged != dismissed, each a distinct lifecycle step", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-life", event: "pending" });
    assert.equal((await nd.markRead(n.notification_id)).state, "READ");
    const ack = await nd.acknowledge(n.notification_id);
    assert.equal(ack.state, "ACKNOWLEDGED");
    assert.equal(ack.acknowledgement_state, "ACKNOWLEDGED");
    assert.equal((await nd.dismiss(n.notification_id)).state, "DISMISSED");
});

test("N11b dismissal leaves the source reference intact and is terminal", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-dis", event: "pending" });
    const d = await nd.dismiss(n.notification_id);
    assert.equal(d.state, "DISMISSED");
    assert.deepEqual(d.source_ref, { entity_type: "approval", entity_id: "apr-dis" });
    // terminal: a later ack is a no-op, state stays DISMISSED
    assert.equal((await nd.acknowledge(n.notification_id)).state, "DISMISSED");
});

test("N15 sensitivity is preserved and the surface summary is redacted unless revealed", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "security_incident", sourceId: "inc-15", event: "confirmed", severity: "critical", privacySensitivity: "SECRET", summary: "exfil from 10.0.0.5" });
    assert.equal(n.privacy_sensitivity, "SECRET");
    assert.equal(n.summary, "[REDACTED]");
    const revealed = await nd.get(n.notification_id, { reveal: true });
    assert.equal(revealed.summary, "exfil from 10.0.0.5");
});

test("N16/N17 cross-surface identity is stable and a reconnect does not duplicate", async () => {
    const acc = createMemoryAccStore();
    const { nd: ndA } = dom(acc);
    const n = await ndA.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-16", event: "pending" });
    const ndB = createNotificationDomain({ acc });              // "reconnect" / second surface, same store
    assert.equal((await ndB.get(n.notification_id)).notification_id, n.notification_id);
    const again = await ndB.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-16", event: "pending" });
    assert.equal(again.notification_id, n.notification_id);
    assert.equal((await ndB.list()).length, 1);
});

test("N18 a restart does not resurrect a resolved notification from a replayed source event", async () => {
    const acc = createMemoryAccStore();
    const { nd } = dom(acc);
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-18", event: "pending" });
    await nd.resolve(n.notification_id);
    const restarted = createNotificationDomain({ acc });
    const replay = await restarted.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-18", event: "pending" });
    assert.equal(replay.notification_id, n.notification_id);
    assert.equal(replay.state, "RESOLVED");                     // not resurrected
    assert.equal((await restarted.list()).length, 1);
});

test("N19/N20 salience is not authority and a notification executes nothing", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "security_incident", sourceId: "inc-19", event: "confirmed", severity: "critical" });
    assert.equal(n.urgency, "INTERRUPTIVE");
    for (const forbidden of ["authority_result", "execute", "approve", "allow", "actuate", "execution_id"]) {
        assert.ok(!(forbidden in n), `notification surface must not expose ${forbidden}`);
    }
    const methods = Object.keys(nd);
    for (const forbidden of ["execute", "approve", "actuate", "allow", "decide"]) {
        assert.ok(!methods.includes(forbidden), `notification domain must not expose ${forbidden}()`);
    }
});

test("policy NONE produces no notification", async () => {
    const { nd } = dom();
    const n = await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: "mis-none", event: "progress", severity: "none" });
    assert.equal(n, null);
    assert.equal((await nd.list()).length, 0);
});

// ---- Stress / dedup (DP §53, §75) ------------------------------------------

test("stress: 500 exact replay deliveries coalesce into ONE notification (0 flood violations)", async () => {
    const { nd } = dom();
    for (let i = 0; i < 500; i += 1) await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "approval", sourceId: "apr-storm", event: "pending" });
    const list = await nd.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].coalesce_count, 500);
});

test("stress: 200 distinct sources stay distinct (no incorrect collapse)", async () => {
    const { nd } = dom();
    for (let i = 0; i < 200; i += 1) await nd.emitSource({ sourceOccurrenceId: "occ-1", sourceOccurrenceSequence: 1, occurredAt: Date.now(), sourceType: "mission", sourceId: `mis-${i}`, event: "failed" });
    assert.equal((await nd.list({ limit: 500 })).length, 200);
});
