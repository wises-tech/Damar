'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntimeComposition } = require('../../src/ui-platform/runtimeComposition');
const { createOwnerBoundShadowBridge, PROVENANCE, CAPABILITY } = require('../../src/ui-platform/ownerBoundShadowBridge');
const agentHub = require('../../src/services/agentHub');
const watchdog = require('../../src/autonomy/watchdog');
const RuntimeExecutor = require('../../src/ai/executors/RuntimeExecutor');
const AIRuntime = require('../../src/ai/runtime/AIRuntime');
const RuntimeOptions = require('../../src/ai/runtime/RuntimeOptions');
const AITool = require('../../src/ai/tools/AITool');
const AIToolRegistry = require('../../src/ai/tools/AIToolRegistry');
const { createInternalGrantDomain } = require('../../src/ai/tools/internalGrant');
const planStore = require('../../src/agent/planStore');
const toolStats = require('../../src/ai/tools/ToolStats');
const { createR8ShadowToolGuard } = require('../../src/core/safety/r8ShadowToolGuard');

function makeComposition(options = {}) {
    return createRuntimeComposition({ agentHub, watchdogClass: watchdog.Watchdog, ...options });
}

test('canonical AgentHub runs the CRV3 shadow runtime through Watchdog, recovery, and one shared snapshot', async () => {
    const composition = makeComposition();
    try {
        composition.start();
        composition.projectProvider({ name: 'model-alpha', category: 'model', latencyMs: 42, ok: true });
        composition.projectProvider({ name: 'gateway-beta', category: 'gateway', latencyMs: 1200, ok: true });
        composition.projectProvider({ name: 'memory-gamma', category: 'memory', latencyMs: 5100, ok: true });
        const result = await composition.runAutonomousCycle('recover');
        const snapshot = composition.snapshot();

        assert.equal(result.accepted, true);
        assert.equal(result.result.taskState, 'COMPLETED');
        assert.equal(snapshot.execution.status, 'COMPLETED');
        assert.equal(snapshot.recovery.state, 'RECOVERED');
        assert.equal(snapshot.readModels.watchdog.data.status, 'DEGRADED');
        assert.equal(snapshot.readModels.selfHealing.data.recoveryState, 'RECOVERED');
        assert.equal(snapshot.timeline.length, 7);
        assert.equal(snapshot.providers.length, 3);
        assert.ok(snapshot.timeline.some(event => event.component === 'AgentHub' && event.summary.includes('completed')));
        assert.ok(snapshot.timeline.some(event => event.component === 'Watchdog' && event.summary.includes('heartbeat')));
        assert.ok(snapshot.timeline.some(event => event.component === 'SelfHealing' && event.recoveryState === 'RECOVERED'));
        assert.equal(snapshot.shadowExecution.provenance, PROVENANCE);
        assert.ok(snapshot.shadowExecution.runtimeMethods.includes('ToolExecutor.execute'));
        assert.equal(snapshot.shadowExecution.providerCalls, 2);
        assert.equal(snapshot.shadowExecution.toolInvocations, 1);
        assert.equal(snapshot.shadowExecution.grantObjectsExposed, false);
        assert.equal(snapshot.shadowExecution.networkCalls, 0);
        assert.equal(snapshot.shadowExecution.credentialsUsed, false);
        assert.match(snapshot.activeCycle.agentHubDispatch, /canonical AgentHub\.run/);
        assert.match(snapshot.activeCycle.selfHealingMode, /not loaded or invoked/);
        assert.match(snapshot.activeCycle.watchdogMode, /not started/);
    } finally {
        const stopped = composition.stop();
        assert.equal(stopped.activeCycle.pendingTimers, 0);
    }
});

test('owner-bound ticket probes reject wrong capability, principal, domain, expiry, revocation, forgery, and replay', async () => {
    const bridge = createOwnerBoundShadowBridge();
    const cases = [
        ['wrong-scope', 'scope_denied'],
        ['principal', 'principal_or_resource_mismatch'],
        ['cross-domain', 'untrusted_grant'],
        ['expired', 'expired_grant'],
        ['revoked', 'revoked_grant'],
        ['forged', 'untrusted_grant']
    ];
    for (const [kind, expected] of cases) {
        const result = await bridge.probeAuthorization(kind);
        assert.equal(result.accepted, false, kind);
        assert.equal(result.reason, expected, kind);
        assert.equal(result.providerCalls, 0, `${kind} denied before provider call`);
        assert.equal(result.toolInvocations, 0, `${kind} denied before tool execution`);
    }
    const replay = await bridge.probeAuthorization('replay');
    assert.equal(replay.accepted, false);
    assert.equal(replay.reason, 'grant_replay');
    assert.equal(replay.firstCallToolInvocations, 1);
    assert.equal(replay.providerCalls, 2);
    assert.equal(CAPABILITY, 'r9r2.shadow.noop');
    assert.equal(bridge.snapshot().grantObjectsExposed, false);
});

test('shadow guard suppresses plan and ToolStats persistence while ordinary RuntimeExecutor persistence remains active', async () => {
    const originalSave = planStore.save;
    const originalRecord = toolStats.record;
    let saves = 0, records = 0;
    planStore.save = () => { saves += 1; };
    toolStats.record = () => { records += 1; };
    try {
        const bridge = createOwnerBoundShadowBridge();
        const task = { taskId: 'persist-shadow', correlationId: 'persist-corr', taskType: 'damar.synthetic.echo' };
        const shadowResult = await bridge.executionPort.executeTask(task, { task, taskId: task.taskId, correlationId: task.correlationId, signal: null });
        assert.equal(shadowResult.simulated, true);
        assert.equal(saves, 0);
        assert.equal(records, 0);

        const ordinary = new RuntimeExecutor({});
        const ordinaryPlan = ordinary.startPlan({ messages: [{ role: 'user', content: 'ordinary persistence check' }] });
        assert.ok(ordinaryPlan);
        ordinary.checkpoint(ordinaryPlan);
        assert.equal(saves, 1);

        const shadow = new RuntimeExecutor({}, { shadowToolGuard: createR8ShadowToolGuard() });
        assert.equal(shadow.startPlan({ messages: [{ role: 'user', content: 'shadow persistence check' }] }), null);
        shadow.checkpoint({ id: 'caller-supplied-plan' });
        assert.equal(saves, 1, 'direct checkpoint calls remain suppressed for branded shadow executors');
        assert.equal(records, 0);
    } finally {
        planStore.save = originalSave;
        toolStats.record = originalRecord;
    }
});

test('request metadata cannot select shadow persistence behavior; ordinary tool execution still records', async () => {
    const originalSave = planStore.save;
    const originalRecord = toolStats.record;
    let saves = 0, records = 0;
    planStore.save = () => { saves += 1; };
    toolStats.record = () => { records += 1; };
    try {
        const registry = new AIToolRegistry();
        registry.register(new AITool({ name: 'r9r2.test.read', description: 'safe read fixture', parameters: { type: 'object', properties: {}, additionalProperties: false },
            meta: { readOnly: true, sideEffects: false, destructive: false, capabilities: [] }, execute: async () => ({ value: 'ok' }) }));
        const runtime = new AIRuntime({}, new RuntimeOptions({ defaultModel: 'fixture', timeout: 1000,
            retry: { enabled: false, attempts: 1, delay: 0 }, logging: { enabled: false }, metrics: { enabled: false }, events: { enabled: false } }));
        runtime.setToolRegistry(registry);
        runtime.registerProvider('fixture', { async chat(request) {
            if (request.messages.some(message => message.role === 'tool')) return { content: 'done', toolCalls: [] };
            return { content: null, toolCalls: [{ id: 'r9r2-test-call', name: 'r9r2.test.read', arguments: {} }] };
        } }).use('fixture');
        const exec = runtime.executor.mintGrant({ authorizedTools: ['r9r2.test.read'], role: 'system', provenance: 'r9r2-normal-runtime-fixture' });
        await runtime.chat({ messages: [{ role: 'user', content: 'read safely' }], exec,
            tools: [{ name: 'r9r2.test.read', parameters: { type: 'object', properties: {}, additionalProperties: false } }],
            metadata: { shadowToolGuard: createR8ShadowToolGuard(), persistence: 'disabled' } });
        assert.ok(saves > 0, 'request metadata did not suppress ordinary checkpoints');
        assert.equal(records, 1, 'request metadata did not suppress ordinary ToolStats');
    } finally {
        planStore.save = originalSave;
        toolStats.record = originalRecord;
    }
});

test('AIRuntime denies wrong-domain and wrong-capability grants before the tool entrypoint', async () => {
    const registry = new AIToolRegistry();
    let invocations = 0;
    registry.register(new AITool({ name: 'r9r2.authority.read', description: 'read-only authority fixture',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        meta: { readOnly: true, sideEffects: false, destructive: false, capabilities: [] },
        execute: async () => { invocations += 1; return { value: 'must not execute' }; } }));
    const runtime = new AIRuntime({}, new RuntimeOptions({ defaultModel: 'fixture', timeout: 1000,
        retry: { enabled: false, attempts: 1, delay: 0 }, logging: { enabled: false }, metrics: { enabled: false }, events: { enabled: false } }));
    runtime.setToolRegistry(registry);
    runtime.registerProvider('fixture', { async chat(request) {
        if (request.messages.some(message => message.role === 'tool')) return { content: 'denied', toolCalls: [] };
        return { content: null, toolCalls: [{ id: 'authority-call', name: 'r9r2.authority.read', arguments: {} }] };
    } }).use('fixture');
    const tools = [{ name: 'r9r2.authority.read', parameters: { type: 'object', properties: {}, additionalProperties: false } }];

    const foreign = createInternalGrantDomain().mintCanonicalInternalGrant({ authorizedTools: ['r9r2.authority.read'], role: 'system', provenance: 'foreign-domain' });
    await runtime.chat({ messages: [{ role: 'user', content: 'foreign grant negative control' }], tools, exec: foreign });
    const wrongCapability = runtime.executor.mintGrant({ authorizedTools: ['r9r2.authority.other'], role: 'system', provenance: 'wrong-capability' });
    await runtime.chat({ messages: [{ role: 'user', content: 'capability negative control' }], tools, exec: wrongCapability });
    assert.equal(invocations, 0);
});

test('unbranded guard lookalikes are rejected by the executor constructor', () => {
    assert.throws(() => new RuntimeExecutor({}, { shadowToolGuard: { before() {}, after() {} } }), /invalid branded shadow ToolGuard/);
});

test('bounded cancellation and timeout release the shadow request and lifecycle timers', async () => {
    for (const [scenario, state] of [['cancel', 'CANCELLED'], ['timeout', 'TIMED_OUT']]) {
        const composition = makeComposition();
        try {
            composition.start();
            const result = await composition.runAutonomousCycle(scenario);
            assert.equal(result.result.taskState, state);
            assert.equal(composition.snapshot().shadowExecution.activeShadowRequests, 0);
        } finally {
            const stopped = composition.stop();
            assert.equal(stopped.activeCycle.pendingTimers, 0);
        }
    }
});
