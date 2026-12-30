'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { VISUAL_STATES } = require('../src/ui-platform/stateBinding');
const { TOKEN_IDS } = require('../src/ui-platform/tokens');
const { project } = require('../src/presence-ui/projection');
const { THEME } = require('../src/presence-ui/theme');
const root = path.resolve(__dirname, '..');
const fixtures = require('../docs/uix-w5/W5_VISUAL_FIXTURES.json');
assert.equal(fixtures.classification, 'TEST_FIXTURE_ONLY');
const ids = new Set();
for (const f of fixtures.fixtures) {
  assert(!ids.has(f.id), `duplicate fixture ${f.id}`); ids.add(f.id);
  assert(VISUAL_STATES.includes(f.state), `unknown W3 state ${f.state}`);
  assert.equal(project({ status: 'ready', freshness: 'LIVE', data: f.source }).binding.visualState, f.state);
}
for (const token of TOKEN_IDS) assert(THEME[token], `missing token ${token}`);
assert.equal(THEME['surface.void'], '#080808'); assert.equal(THEME['surface.ambient'], '#101010');
const source = fs.readFileSync(path.join(root, 'src/presence-ui/browser/runtime.js'), 'utf8');
assert(!source.includes('W5_VISUAL_FIXTURES'), 'fixtures in production');
assert(!source.includes('innerHTML'), 'HTML injection');
for (const imported of ['apiClient', 'readModelClient', 'queryCache', 'subscriptions', 'commandClient', 'components', 'entityRefs']) assert(source.includes(`ui-platform/${imported}`), `broken W4 reference ${imported}`);
assert(source.includes("surfaceId = 'damar.presence.primary'"));
const scenarios = require('../docs/uix-w5/W5_ACCEPTANCE_SCENARIOS.json'); assert.equal(scenarios.candidate, false); assert.equal(scenarios.scenarios.length, 18);
const manifest = require('../docs/uix-w5/W5_MANIFEST.json');
const components = require('../src/ui-platform/components');
const componentIds = new Set();
for (const record of manifest.records) {
  assert(!componentIds.has(record.id), `duplicate Presence ID ${record.id}`); componentIds.add(record.id);
  assert.equal(record.state_owner, 'projection_only');
  assert(['none', 'canonical_command_delegation_only'].includes(record.authority_relevance));
  for (const state of record.supported_visual_states) assert(VISUAL_STATES.includes(state));
  for (const primitive of record.primitive_refs) assert.equal(typeof components[primitive], 'function');
  assert(fs.existsSync(path.join(root, record.implementation_ref)));
  for (const field of ['implementation_state', 'surface', 'canonical_inputs', 'actions', 'authority_relevance', 'responsive_modes', 'accessibility_status', 'reduced_motion_status', 'privacy_behavior', 'current_future_classification', 'test_status']) assert(record[field] !== undefined, `missing manifest field ${field}`);
}
for (const id of ['native-desktop-host', 'tray', 'presence-wake-word', 'presence-barge-in', 'continuous-awareness', 'ocr-window-capture', 'damar-browser', 'project-intelligence']) assert.notEqual(manifest.capabilities.find(c => c.id === id)?.classification, 'CURRENT_IMPLEMENTED');
assert.equal(manifest.candidate, false);
console.log(JSON.stringify({ status: 'PASS', scope: 'PARTIAL_HOST_CORE_ARTIFACTS_ONLY', fixtureCount: ids.size, componentCount: componentIds.size, w3States: VISUAL_STATES.length, tokens: TOKEN_IDS.length, candidate: false, fullW5AcceptanceValidation: 'PENDING' }));
