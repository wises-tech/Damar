"use strict";
// Fase 4 fix: createWorkGraph steps branch must translate step-local
// dependency references (step ids / indexes) into node workIds, and chain
// dependency-free steps in SEQUENTIAL / REVIEW_CHAIN graphs - previously
// the raw step ids were copied verbatim, so chained steps-graphs either
// threw in assertAcyclic or could never become ready in runGraph.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkGraph, runGraph } = require("../../src/services/pandawaOrchestrator");

const MEMBERS = ["pandawa:sadewa", "pandawa:janaka", "pandawa:nakula"];

test("steps dependsOn by step id is remapped to workIds", () => {
  const g = createWorkGraph({ type: "PARALLEL", objective: "chain", members: MEMBERS, steps: [
    { id: "s1", agent: "pandawa:sadewa", task: "first" },
    { id: "s2", agent: "pandawa:janaka", task: "second", dependsOn: ["s1"] },
    { id: "s3", agent: "pandawa:nakula", task: "third", dependencies: [0] },
  ] });
  const [a, b, c] = g.nodes;
  assert.deepEqual(a.dependencies, []);
  assert.deepEqual(b.dependencies, [a.workId]);
  assert.deepEqual(c.dependencies, [a.workId]);
  assert.equal(b.status, "QUEUED"); // waits for its dependency
  assert.equal(a.status, "READY");
});

test("SEQUENTIAL steps without declared deps chain linearly", () => {
  const g = createWorkGraph({ type: "SEQUENTIAL", objective: "seq", members: MEMBERS, steps: [
    { agent: "pandawa:sadewa", task: "one" },
    { agent: "pandawa:janaka", task: "two" },
    { agent: "pandawa:nakula", task: "three" },
  ] });
  const [a, b, c] = g.nodes;
  assert.deepEqual(b.dependencies, [a.workId]);
  assert.deepEqual(c.dependencies, [b.workId]);
});

test("runGraph executes a steps chain in dependency order", async () => {
  const g = createWorkGraph({ type: "PARALLEL", objective: "order", members: MEMBERS, steps: [
    { id: "s1", agent: "pandawa:sadewa", task: "first" },
    { id: "s2", agent: "pandawa:janaka", task: "second", dependsOn: ["s1"] },
  ] });
  const order = [];
  const out = await runGraph(g, { execute: async node => { order.push(node.objective); return { ok: true }; } });
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(out.results.length, 2);
});

test("unknown dependency reference still fails loud", () => {
  assert.throws(() => createWorkGraph({ type: "PARALLEL", objective: "bad", members: MEMBERS, steps: [
    { id: "s1", agent: "pandawa:sadewa", task: "x", dependsOn: ["nope"] },
  ] }), /PANDAWA_DEP/);
});
