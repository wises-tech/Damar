"use strict";
// Fase 4: Werkudara's supervisory role (owner design) + the INCOMPLETE
// completeness label (blueprint 17). The controlled-deviation scenario is
// the negative test: a worker whose turn uses a tool outside its granted
// scope MUST be flagged and escalated; a clean turn MUST pass as SESUAI.
const test = require("node:test");
const assert = require("node:assert/strict");

const { createSupervisor } = require("../../src/services/pandawaSupervisor");
const orch = require("../../src/services/pandawaOrchestrator");

test("supervisor: clean turn inside granted scope -> SESUAI, no escalation", () => {
    const published = [];
    const sup = createSupervisor({ publish: (t, p) => published.push([t, p]), now: () => 123 });
    const rec = sup.reviewTurn({
        workerId: "pandawa:sadewa", task: "verifikasi fakta", sessionId: "s1",
        grantedTools: ["web.search", "web.fetch"],
        toolCalls: [{ tool: "web.search" }, { tool: "web.fetch" }],
        deniedAttempts: [],
    });
    assert.equal(rec.verdict, "SESUAI");
    assert.equal(rec.supervisor, "pandawa:werkudara");
    assert.equal(rec.authority, null);
    assert.equal(published.length, 0);
    assert.equal(sup.records().length, 1);
});

test("supervisor: controlled deviation - out-of-scope tool is detected and escalated", () => {
    const published = [];
    const sup = createSupervisor({ publish: (t, p) => published.push([t, p]), now: () => 456 });
    const rec = sup.reviewTurn({
        workerId: "pandawa:janaka", task: "tulis fungsi tambah", sessionId: "s2",
        grantedTools: ["fs.read"],
        toolCalls: [{ tool: "fs.read" }, { tool: "shell.exec" }],
        deniedAttempts: [],
    });
    assert.equal(rec.verdict, "DEVIASI_TERDETEKSI");
    assert.deepEqual(rec.findings.map(f => f.kind), ["TOOL_OUT_OF_SCOPE"]);
    assert.equal(rec.findings[0].tool, "shell.exec");
    assert.equal(published.length, 1);
    assert.equal(published[0][0], "pandawa:supervision");
    assert.equal(published[0][1].workerId, "pandawa:janaka");
    assert.equal(sup.deviations().length, 1);
});

test("supervisor: a guard-denied attempt is a deviation even with no scope list", () => {
    const sup = createSupervisor({ now: () => 789 });
    const rec = sup.reviewTurn({
        workerId: "pandawa:nakula", task: "analisis", sessionId: "s3",
        grantedTools: null,
        toolCalls: [],
        deniedAttempts: [{ tool: "net.fetch" }],
    });
    assert.equal(rec.verdict, "DEVIASI_TERDETEKSI");
    assert.equal(rec.findings[0].kind, "DENIED_ATTEMPT");
});

test("supervisor: records are frozen and authority-free; ledger is bounded", () => {
    const sup = createSupervisor({ now: () => 1, ledgerLimit: 3 });
    for (let i = 0; i < 6; i++) sup.reviewTurn({ workerId: "pandawa:sadewa", task: "t" + i, grantedTools: [], toolCalls: [] });
    assert.equal(sup.records().length, 3);
    const rec = sup.records()[0];
    assert.ok(Object.isFrozen(rec));
    assert.equal(rec.authority, null);
});

test("orchestrator: failed node is INCOMPLETE and the label propagates to dependents", async () => {
    const graph = orch.createWorkGraph({
        type: "SEQUENTIAL", objective: "rantai uji",
        steps: [
            { agent: "puntadewa", objective: "langkah 1" },
            { agent: "sadewa", objective: "langkah 2" },
            { agent: "nakula", objective: "langkah 3" },
        ],
    });
    // steps graphs carry no dependencies (verified live); chain manually on
    // the runGraph input the same way a caller must today.
    const chained = { ...graph, nodes: graph.nodes.map((n, i) => ({ ...n, dependencies: i ? [graph.nodes[i - 1].workId] : [] })) };
    const out = await orch.runGraph(chained, {
        execute: async (node) => {
            if (node.ownerEntity === "pandawa:sadewa") throw new Error("boom");
            return "ok-" + node.ownerEntity;
        },
    });
    const byOwner = Object.fromEntries(out.results.map(r => [r.producingEntity, r]));
    assert.equal(byOwner["pandawa:puntadewa"].completeness, "COMPLETE");
    assert.equal(byOwner["pandawa:sadewa"].completeness, "INCOMPLETE");
    assert.equal(byOwner["pandawa:nakula"].completeness, "INCOMPLETE");   // propagated through the failed dependency
    assert.equal(byOwner["pandawa:nakula"].authority, null);
});

test("orchestrator: parallel cap - maxActiveWorkers is enforced", async () => {
    let active = 0, peak = 0;
    const graph = orch.createWorkGraph({
        type: "PARALLEL", objective: "uji paralel",
        members: ["puntadewa", "sadewa", "nakula", "janaka", "werkudara"],
        bounds: { maxActiveWorkers: 2 },
    });
    await orch.runGraph(graph, {
        execute: async () => {
            active++; peak = Math.max(peak, active);
            await new Promise(r => setTimeout(r, 25));
            active--;
            return "ok";
        },
    });
    assert.ok(peak <= 2, `peak concurrency ${peak} must stay <= cap 2`);
});
