'use strict';
// SPIKE (engineering probe, not a product test): can the isolated host drive Core's REAL authority flow?
// Owner enrollment (vault) -> self-signed owner proof -> propose -> ratify -> provision a scoped grant ->
// loadAndEvaluateAuthority. Runs in a fresh scratch copy of core-snapshot/src with an isolated home; never touches the
// canonical repository. Usage: node tests/spike-authority.cjs   (re-executes itself once with the isolated environment)
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), SNAPSHOT = path.join(root, 'core-snapshot');
if (process.env.DAMAR_SPIKE_CHILD !== '1') {
  const dir = `D:/Damar/R9_WORK/r7r3-scratch/claude-auth-spike-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
  const home = path.join(dir, 'home');
  for (const sub of ['tmp', 'AppData/Roaming', 'AppData/Local']) fs.mkdirSync(path.join(home, sub), { recursive: true });
  fs.cpSync(path.join(SNAPSHOT, 'src'), path.join(dir, 'canonical/src'), { recursive: true });
  fs.copyFileSync(path.join(SNAPSHOT, 'package.json'), path.join(dir, 'canonical/package.json'));
  for (const sub of ['canonical/cwd', 'canonical/configs']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const env = { SystemRoot: process.env.SystemRoot, PATH: `${process.env.SystemRoot}\\System32`, USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData/Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData/Local'), TEMP: path.join(home, 'tmp'), TMP: path.join(home, 'tmp'), NODE_ENV: 'test', NODE_PATH: path.join(SNAPSHOT, 'node_modules'),
    DAMAR_SPIKE_CHILD: '1', DAMAR_SPIKE_DIR: dir };
  const r = spawnSync(process.execPath, [__filename], { env, cwd: path.join(dir, 'canonical/cwd'), encoding: 'utf8', timeout: 120000 });
  process.stdout.write(r.stdout || ''); process.stderr.write((r.stderr || '').slice(-3000));
  process.exit(r.status ?? 1);
}
(async () => {
  const C = path.join(process.env.DAMAR_SPIKE_DIR, 'canonical/src');
  const log = (step, ok, detail) => console.log(JSON.stringify({ step, ok, detail }));
  try {
    const { ensureCanonicalComposed } = require(path.join(C, 'authority/ownerTrustComposition.js'));
    const comp = await ensureCanonicalComposed();
    log('owner-trust composed', !!comp, { durable: comp.durable, state: comp.registry.getState?.() });
    if (comp.registry.getState?.() !== 'ACTIVE') {
      const challenge = await comp.firstOwnerBootstrap.begin({ principalId: 'owner-cli-local', mode: 'damar-vault' });
      log('bootstrap begin', !!challenge?.ceremonyId, Object.keys(challenge || {}));
      const done = await comp.firstOwnerBootstrap.complete({ ceremonyId: challenge.ceremonyId, signature: null });
      log('bootstrap complete', !!done, done);
    }
    const proof = await comp.selfSignOwnerProof({ purpose: 'owner-proof' });
    log('self-signed owner proof', !!proof, proof ? { kind: proof.kind, credentialId: proof.credentialId } : null);
    const prod = await require(path.join(C, 'authority/productionComposition.js')).ensureProductionAuthorityComposed();
    log('production authority composed', !!prod?.canonicalOwner, { ownerTrustError: prod.ownerTrustError ? String(prod.ownerTrustError.message || prod.ownerTrustError) : null });
    const owner = comp.registry.getOwner();
    const proposalId = 'prop-' + crypto.randomUUID(), ratificationId = 'rat-' + crypto.randomUUID();
    const scope = ['path:hello.py'];
    const proposal = await prod.canonicalOwner.proposeEvolution({ proposalId, kind: 'authority_expansion', createdBy: 'damar-cli',
      problem: 'Agent needs to create hello.py in the workspace', proposedChange: 'Allow damar.workspace create on path:hello.py once',
      requestedAuthority: { capabilityId: 'damar.workspace', subject: owner.principalId, actions: ['create'], scope, maxExecutions: 1, expiresAt: new Date(Date.now() + 60000).toISOString() } });
    log('proposeEvolution', !!proposal, proposal);
    const ratified = await prod.ratifyAsOwner({ proof, ratification: { ratificationId, proposalId, decision: 'APPROVED', expiryAt: new Date(Date.now() + 60000).toISOString() } });
    log('ratifyAsOwner', ratified?.applied !== false, ratified);
    const grant = await prod.provisionAuthority({ proposalId, ratificationId });
    log('provisionAuthority', !!grant, grant);
    const { loadAndEvaluateAuthority } = require(path.join(C, 'authority/evaluate.js'));
    const evaluation = await loadAndEvaluateAuthority(prod.canonicalOwner.store, { capabilityId: 'damar.workspace', action: 'create', scope, identity: { principalId: owner.principalId }, nowMs: Date.now() });
    log('loadAndEvaluateAuthority', !!evaluation, { decision: evaluation?.decision, reason: evaluation?.reason ?? evaluation?.reasonCode });
    // Host-owned instance of Core's canonical capability execution bridge (real replay ledger + witness + audit).
    const bridgeMod = require(path.join(C, 'manager/internal/canonicalCapabilityExecution.js'));
    const Bridge = bridgeMod.CanonicalCapabilityExecution;
    const { createCanonicalReplayLedger } = require(path.join(C, 'manager/internal/canonicalReplayLedger.js'));
    const { createCanonicalReplayWitness } = require(path.join(C, 'manager/internal/canonicalReplayWitness.js'));
    const { createCanonicalAuditAcknowledger } = require(path.join(C, 'manager/internal/canonicalAuditAcknowledger.js'));
    const dir = process.env.DAMAR_SPIKE_DIR, ws = path.join(dir, 'workspace');
    fs.mkdirSync(ws, { recursive: true });
    const replayStore = createCanonicalReplayLedger({ file: path.join(dir, 'replay.sqlite'), rollbackAnchor: createCanonicalReplayWitness(path.join(dir, 'replay.witness.jsonl')) });
    log('replay store', !!replayStore, { rollbackResistance: replayStore.rollbackResistance });
    const bridge = new Bridge({ replayStore });
    bridge.installAuditAcknowledger(createCanonicalAuditAcknowledger({ dir: path.join(dir, 'audit') }));
    bridge.registerCapability({ capabilityId: 'damar.workspace', operation: 'create', driverId: 'damar-cli-workspace', driver: async ({ parameters }) => {
      fs.writeFileSync(path.join(ws, parameters.path), parameters.content, { flag: 'wx' }); return { written: true, path: parameters.path };
    } });
    bridge.registerVerifier('damar.workspace', async (parameters, result) => ({ checks: [{ name: 'file exists', passed: fs.existsSync(path.join(ws, parameters.path)) }] }));
    const outcome = await bridge.execute({ capabilityId: 'damar.workspace', operation: 'create', parameters: { path: 'hello.py', content: 'print(1)\n' }, evaluation, requestId: 'req-' + crypto.randomUUID() });
    log('bridge execute', outcome?.outcome === 'EXECUTED_VERIFIED', { outcome: outcome?.outcome, reason: outcome?.reason, effectInvoked: outcome?.effectInvoked, fileExists: fs.existsSync(path.join(ws, 'hello.py')) });
    const again = await bridge.execute({ capabilityId: 'damar.workspace', operation: 'create', parameters: { path: 'hello.py', content: 'print(1)\n' }, evaluation, requestId: 'req-' + crypto.randomUUID() });
    log('bridge replay of the same request', true, { outcome: again?.outcome, reason: again?.reason, effectInvoked: again?.effectInvoked });
    const unscoped = await loadAndEvaluateAuthority(prod.canonicalOwner.store, { capabilityId: 'damar.workspace', action: 'create', scope: ['path:other.py'], identity: { principalId: owner.principalId }, nowMs: Date.now() });
    log('different path is not authorized', unscoped?.reason !== 'AUTHORIZED', { reason: unscoped?.reason });
    if (typeof prod.canonicalOwner.consumeExecution === 'function') { const c = await prod.canonicalOwner.consumeExecution('damar.workspace'); log('consumeExecution', true, c); }
    const after = await loadAndEvaluateAuthority(prod.canonicalOwner.store, { capabilityId: 'damar.workspace', action: 'create', scope, identity: { principalId: owner.principalId }, nowMs: Date.now() });
    log('after consumption (Allow once spent)', after?.reason !== 'AUTHORIZED', { reason: after?.reason });
  } catch (error) {
    log('exception', false, String(error && (error.stack || error.message || error)).slice(0, 1500));
    process.exitCode = 1;
  }
})();
