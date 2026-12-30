const test = require("node:test");
const assert = require("node:assert/strict");

const { createRuntimeHost } = require("../../src/runtime/host/runtimeHost");
const aiRuntime = require("../../src/services/aiRuntimeService");
const embodiment = require("../../src/embodiment");

function addObservation(host, sample) {
    const body = host.core.wave1.body;
    const clock = embodiment.manualClock(Date.now());
    body.registerProducer("production.test");
    const discovered = body.ingest(embodiment.makeEvent({
        type: "DEVICE_DISCOVERED",
        source: "production.test",
        provenance: "OBSERVATION",
        subject: "host.os:production",
        clock,
        payload: {
            descriptor: {
                deviceId: "host.os:production",
                deviceClass: "CAMERA",
                displayName: "production sensor",
                capabilities: ["vision.capture"]
            }
        }
    }));
    assert.equal(discovered.accepted, true);
    const observed = body.ingest(embodiment.makeEvent({
        type: "SENSOR_OBSERVATION",
        source: "production.test",
        provenance: "OBSERVATION",
        subject: "host.os:production",
        clock,
        payload: { channel: { id: "vision.capture" }, sample }
    }));
    assert.equal(observed.accepted, true);
}

async function assembleFor(message) {
    const result = await aiRuntime.assemble({
        messages: [{ role: "user", content: message }],
        channel: "test",
        tools: [],
        contextRefs: []
    });
    return result.messages.map(item => item.content).join("\n");
}

test("W1 production composition automatically binds observation projection", async (t) => {
    const originalBind = aiRuntime.bindObservationProjection;
    let bindCount = 0;
    aiRuntime.bindObservationProjection = function (projection) {
        bindCount += 1;
        return originalBind.call(this, projection);
    };
    let host;
    try {
        host = await createRuntimeHost({
            coreOptions: { enableSensoriumLifecycle: false }
        });
    }
    finally {
        aiRuntime.bindObservationProjection = originalBind;
    }
    t.after(() => host.shutdown("test"));

    assert.equal(bindCount, 1, "canonical production composition binds exactly once");
    assert.strictEqual(
        aiRuntime.observationProjection,
        host.core.observationProjection,
        "canonical RuntimeHost must bind its projection without caller setup"
    );

    addObservation(host, { value: 21.5, unit: "C" });
    const context = await assembleFor("vision sensor.production");
    assert.match(context, /sensor host\.os:production\/vision\.capture/);
    assert.match(context, /21\.5/);
});

test("W1 production cognition is materially counterfactual across observations", async (t) => {
    const hostA = await createRuntimeHost({
        coreOptions: { enableSensoriumLifecycle: false }
    });
    t.after(() => hostA.shutdown("test-a"));
    addObservation(hostA, { value: 18, unit: "C" });
    const contextA = await assembleFor("vision sensor.production");
    await hostA.shutdown("test-a");

    const hostB = await createRuntimeHost({
        coreOptions: { enableSensoriumLifecycle: false }
    });
    t.after(() => hostB.shutdown("test-b"));
    addObservation(hostB, { value: 31, unit: "C" });
    const contextB = await assembleFor("vision sensor.production");

    assert.notEqual(contextA, contextB);
    assert.match(contextA, /18/);
    assert.match(contextB, /31/);
});
