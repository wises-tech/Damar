'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntimeComposition } = require('../../src/ui-platform/runtimeComposition');
const { createR9R3SelfHealingFixture } = require('../../src/ui-platform/isolatedSelfHealingAdapter');
const agentHub = require('../../src/services/agentHub');
const watchdog = require('../../src/autonomy/watchdog');
const { createInternalGrantDomain } = require('../../src/ai/tools/internalGrant');

function makeComposition(fixture) {
    return createRuntimeComposition({ agentHub, watchdogClass: watchdog.Watchdog, isolatedSelfHealingEngine: fixture.engine });
}

test('Gate A: actual SelfHealingEngine.recover runs through composition with fake ToolBus and in-memory logging', async () => {
    const fixture = createR9R3SelfHealingFixture();
    const composition = makeComposition(fixture);
    try {
        composition.start();
        const cycle = await composition.runAutonomousCycle('recover');
        const snapshot = composition.snapshot();
        assert.equal(cycle.result.taskState, 'COMPLETED');
        assert.equal(snapshot.recovery.state, 'RECOVERED');
        assert.equal(snapshot.recovery.outcome.result.detail, 'synthetic in-memory checkpoint released');
        assert.match(snapshot.activeCycle.selfHealingMode, /SelfHealingEngine\.recover/);
        assert.equal(fixture.snapshot().externalEffects, false);
        assert.equal(fixture.getCalls().length, 1);
        assert.equal(fixture.getCalls()[0].name, fixture.toolName);
        assert.equal(fixture.getCalls()[0].capabilityCount, 0);
        assert.equal(fixture.getCalls()[0].role, null);
        assert.equal(fixture.getCalls()[0].internal, false);
        assert.equal(fixture.getJournal().length, 2);
        assert.equal(fixture.getJournal().every(row => row.statement.includes('INSERT INTO autonomy_log')), true);
        assert.equal(fixture.engine.toolBus, fixture.toolBusAdapter);
        assert.equal(fixture.engine.database, fixture.databaseAdapter);
        assert.equal(fixture.engine.initialize, fixture.initializeAdapter);
    } finally {
        composition.stop();
    }
});

test('Gate A: real engine failure and timeout results reach shared recovery status', async () => {
    for (const [scenario, expectedText] of [
        ['recovery-failure', 'synthetic isolated recovery failure'],
        ['recovery-timeout', 'synthetic isolated recovery timeout']
    ]) {
        const fixture = createR9R3SelfHealingFixture();
        const composition = makeComposition(fixture);
        try {
            composition.start();
            const cycle = await composition.runAutonomousCycle(scenario);
            const snapshot = composition.snapshot();
            assert.equal(cycle.result.taskState, 'FAILED', scenario);
            assert.equal(snapshot.recovery.state, 'FAILED', scenario);
            assert.match(snapshot.recovery.outcome.error, new RegExp(expectedText), scenario);
            if (scenario === 'recovery-timeout') assert.equal(snapshot.recovery.outcome.timedOut, true);
            assert.equal(fixture.getCalls().length, 1, scenario);
            assert.equal(fixture.getJournal().length, 2, scenario);
        } finally {
            const stopped = composition.stop();
            assert.equal(stopped.activeCycle.pendingTimers, 0);
        }
    }
});

test('Gate A: cancellation during the isolated engine call aborts its injected ToolBus and task', async () => {
    let composition;
    const fixture = createR9R3SelfHealingFixture({ onToolCall: request => {
        if (request.args?.scenario === 'recovery-cancel') composition.cancelSimulationTask(request.args.taskId);
    } });
    composition = makeComposition(fixture);
    try {
        composition.start();
        const cycle = await composition.runAutonomousCycle('recovery-cancel');
        const snapshot = composition.snapshot();
        assert.equal(cycle.result.taskState, 'CANCELLED');
        assert.equal(snapshot.recovery.state, 'REJECTED');
        assert.equal(snapshot.recovery.outcome.cancelled, true);
        assert.equal(fixture.getCalls().length, 1);
        assert.equal(fixture.getCalls()[0].signalPresent, true);
        assert.equal(fixture.getJournal().length, 2);
    } finally {
        const stopped = composition.stop();
        assert.equal(stopped.activeCycle.pendingTimers, 0);
    }
});

test('Gate A: permission, wrong scope, foreign authority domain and metadata attempts fail closed', async () => {
    const fixture = createR9R3SelfHealingFixture();
    const engine = fixture.engine;
    const base = { tool: fixture.toolName, goalId: 'authority-fixture', internal: false };

    const permission = await engine.recover({ ...base, error: new Error('forbidden synthetic recovery') });
    assert.equal(permission.klass, 'permission');
    assert.equal(permission.outcome.authorityLimit, true);
    assert.equal(fixture.getCalls().length, 0);

    const wrongScope = await engine.recover({ ...base, error: new Error('synthetic timeout'), capabilitySet: ['another.synthetic.scope'] });
    assert.equal(wrongScope.outcome.ok, false);
    assert.equal(fixture.getDenials().length, 1);

    const foreignGrant = createInternalGrantDomain().mintCanonicalInternalGrant({
        authorizedTools: ['another.synthetic.scope'], role: 'system', provenance: 'foreign-selfhealing-domain'
    });
    const foreign = await engine.recover({ ...base, error: new Error('synthetic timeout'), exec: foreignGrant, capabilitySet: [] });
    assert.equal(foreign.outcome.ok, false);
    assert.equal(fixture.getDenials().length, 2);
    assert.equal(fixture.getCalls().length, 0);

    const metadata = await engine.recover({ ...base, error: new Error('synthetic timeout'), capabilitySet: [],
        metadata: { internal: true, role: 'system', capabilitySet: ['r9r3.synthetic.recovery'] } });
    assert.equal(metadata.outcome.ok, true);
    assert.equal(fixture.getCalls().length, 1);
    assert.equal(fixture.getCalls()[0].role, null);
    assert.equal(fixture.getCalls()[0].internal, false);
});

test('Gate A requires a factory-branded isolated engine, not the production singleton', () => {
    const SelfHealing = require('../../src/autonomy/SelfHealingEngine');
    assert.throws(() => createRuntimeComposition({ isolatedSelfHealingEngine: SelfHealing }), /isolated adapter factory/);
});
