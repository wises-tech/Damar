const test = require("node:test");
const assert = require("node:assert/strict");

const embodiment = require("../../src/embodiment");
const { createObservationProjection } = require("../../src/ai/context/observationProjection");
const ContextPipeline = require("../../src/ai/context/Pipeline");

test("W1 observation projection preserves owner, provenance, freshness and boundedness", async () => {
    const clock = embodiment.manualClock(Date.now());
    const body = embodiment.createBodySchema({ clock });
    body.registerProducer("fake.discovery");
    const adapter = embodiment.createFakeDiscoveryAdapter({ script: [[{
        discover: [{ deviceId: "host.os:office", deviceClass: "HOST", displayName: "office",
            capabilities: ["audio.capture"] }]
    }]] });
    embodiment.runDiscoveryCycle(body, adapter);
    body.ingest(embodiment.makeEvent({ type: "SENSOR_OBSERVATION", source: "fake.discovery",
        provenance: "OBSERVATION", subject: "host.os:office", clock,
        payload: { channel: { id: "audio.capture" }, sample: { level: 0.42 } } }));

    const projection = createObservationProjection({ body, clock, maxItems: 2, maxAgeMs: 100 });
    const items = projection.toContextItems();
    assert.equal(items.length, 2);
    assert.ok(items.every(item => item.kind === "tool_observation"));
    assert.ok(items.some(item => item.source === "sensorium"));
    assert.ok(items.every(item => item.provenance && item.metadata.source));
    assert.ok(items.every(item => !Object.hasOwn(item, "authority")));

    const result = await ContextPipeline.select({
        messages: [{ role: "user", content: "audio office level" }],
        includeMind: false,
        observationProjection: projection
    });
    assert.match(result.messages.map(m => m.content).join("\n"), /sensor|device/);

    clock.advance(101);
    assert.ok(projection.toContextItems().some(item => item.freshness.state === "stale"));
});

test("W1 production Sensorium lifecycle registers, samples once, and stops idempotently", () => {
    const clock = embodiment.manualClock(Date.now());
    const body = embodiment.createBodySchema({ clock });
    const adapter = embodiment.createFakeDiscoveryAdapter({
        id: "fake.lifecycle",
        script: [[{ discover: [{ deviceId: "host.os:lifecycle", deviceClass: "HOST", displayName: "lifecycle" }] }]]
    });
    const lifecycle = embodiment.createProductionSensoriumLifecycle({
        body, adapter, intervalMs: 60_000
    });
    const started = lifecycle.start();
    assert.equal(started.state, "STARTED");
    assert.equal(started.initial.ok, true);
    assert.equal(body.getDevice("host.os:lifecycle").descriptor.state, "online");
    assert.equal(lifecycle.status().cycleCount, 1);
    assert.equal(lifecycle.stop().timerActive, false);
    assert.equal(lifecycle.stop().state, "STOPPED");
});

test("W1 Mata Dewa on-demand observations use the same Context Pipeline boundary", async () => {
    const now = Date.now();
    const service = { observations: new Map([["quake-1", {
        id: "quake-1", source: "usgs", type: "earthquake", observedAt: now,
        receivedAt: now, confidence: 0.8, attributes: { magnitude: 4.1 }
    }]]) };
    const projection = createObservationProjection({ mataDewa: service, maxAgeMs: 60_000 });
    const [item] = projection.toContextItems();
    assert.equal(item.source, "mata-dewa");
    assert.equal(item.metadata.observationType, "spatial_observation");
    assert.equal(item.freshness.state, "known");
    const result = await ContextPipeline.select({
        messages: [{ role: "user", content: "earthquake usgs" }],
        includeMind: false,
        observationProjection: projection
    });
    assert.match(result.messages.map(m => m.content).join("\n"), /spatial earthquake/);
});
