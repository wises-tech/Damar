'use strict';
// Greeting feature: the display name lives ONLY in Core's centralized settings
// (default empty until onboarding sets it; no personal name ships); Presence
// renders "Good <band>, <name>" from the config value + local machine time.
// Bands (Owner spec): morning 05:00-10:59, afternoon 11:00-14:59,
// evening 15:00-18:59, night 19:00-04:59.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');

function loadI18n() {
  const file = path.join(__dirname, '..', 'src', 'presence', 'renderer', 'presence-i18n.js');
  const sandbox = {
    console, TextDecoder, Uint8Array,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    window: { dispatchEvent: () => true, addEventListener() {} },
    document: { body: null, addEventListener() {}, documentElement: { dataset: {} } },
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { language: 'en' },
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: 'presence-i18n.js' });
  return sandbox.window.DAMAR_I18N;
}

test('greeting bands: every boundary hour maps to the Owner band', () => {
  const { greetingBand } = loadI18n();
  const expect = { 0: 'night', 2: 'night', 4: 'night', 5: 'morning', 8: 'morning', 10: 'morning',
    11: 'afternoon', 13: 'afternoon', 14: 'afternoon', 15: 'evening', 17: 'evening', 18: 'evening',
    19: 'night', 21: 'night', 23: 'night' };
  for (const [h, band] of Object.entries(expect)) assert.equal(greetingBand(Number(h)), band, `hour ${h}`);
});

test('greeting text: config name is used, empty name omits it, both languages share bands', () => {
  const I = loadI18n();
  I.setLang('en');
  assert.equal(I.t('greeting', 9, 'Maronns'), 'Good morning, Maronns.');
  assert.equal(I.t('greeting', 12, 'Maronns'), 'Good afternoon, Maronns.');
  assert.equal(I.t('greeting', 16, 'Maronns'), 'Good evening, Maronns.');
  assert.equal(I.t('greeting', 21, 'Maronns'), 'Good night, Maronns.');
  assert.equal(I.t('greeting', 3, 'Maronns'), 'Good night, Maronns.');
  assert.equal(I.t('greeting', 9, ''), 'Good morning.');
  assert.equal(I.t('greeting', 21, ''), 'Good night.');
  I.setLang('id');
  assert.equal(I.t('greeting', 9, 'Maronns'), 'Selamat pagi, Maronns.');
  assert.equal(I.t('greeting', 13, 'Maronns'), 'Selamat siang, Maronns.');
  assert.equal(I.t('greeting', 17, 'Maronns'), 'Selamat sore, Maronns.');
  assert.equal(I.t('greeting', 23, 'Maronns'), 'Selamat malam, Maronns.');
  assert.equal(I.t('greeting', 23, ''), 'Selamat malam.');
});

test('config: default name is empty from centralized Core settings; Dashboard update is what Presence reads', () => {
  const { createCoreSettings } = require('../src/core-host/core-settings.cjs');
  const { settingsFrom, DEFAULTS } = require('../src/presence/core-presence.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-greet-'));
  const settings = createCoreSettings({ file: path.join(dir, 'core-settings.json'), isProtected: () => false });
  // Fresh install: no name ships; onboarding/Control sets it. The
  // Presence-side fallback default agrees (one value, two readers), and
  // the greeting without a name is still a complete greeting.
  assert.equal(settings.view().presence.displayName, '');
  assert.equal(DEFAULTS.displayName, '');
  assert.equal(settingsFrom({}).displayName, '');
  assert.equal(settingsFrom({ presence: settings.view().presence }).displayName, '');
  // Owner renames in Control Dashboard -> the same value reaches Presence.
  settings.update({ presence: { displayName: 'Bray' } });
  assert.equal(settings.view().presence.displayName, 'Bray');
  assert.equal(settingsFrom({ presence: settings.view().presence }).displayName, 'Bray');
  // Clearing the field yields a nameless greeting (never a shipped dummy).
  settings.update({ presence: { displayName: '' } });
  assert.equal(settingsFrom({ presence: settings.view().presence }).displayName, '');
  // Invalid values are rejected at the Dashboard boundary and fall back to the
  // default on the Presence reader.
  assert.throws(() => settings.update({ presence: { displayName: 'x'.repeat(41) } }), /PRESENCE_SETTINGS_INVALID/);
  assert.equal(settingsFrom({ presence: { displayName: 'x'.repeat(41) } }).displayName, '');
  assert.equal(settingsFrom({ presence: { displayName: ' Ada ' } }).displayName, 'Ada');
});

test('salutation: the configured address overrides the display name; changing config changes the greeting with no code change', () => {
  const { createCoreSettings } = require('../src/core-host/core-settings.cjs');
  const { settingsFrom } = require('../src/presence/core-presence.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-salut-'));
  const settings = createCoreSettings({ file: path.join(dir, 'core-settings.json'), isProtected: () => false });
  const addressOf = cfg => (cfg.salutation && cfg.salutation.trim()) || cfg.displayName || '';
  // Default: no salutation stored -> the greeting addresses the display name.
  settings.update({ presence: { displayName: 'Maronns' } });
  let cfg = settingsFrom({ presence: settings.view().presence });
  assert.equal(cfg.salutation, '');
  assert.equal(addressOf(cfg), 'Maronns');
  // Owner sets a salutation in Control Dashboard -> Presence reads the same
  // centralized config and the greeting follows immediately.
  settings.update({ presence: { salutation: 'bos' } });
  cfg = settingsFrom({ presence: settings.view().presence });
  assert.equal(cfg.salutation, 'bos');
  assert.equal(addressOf(cfg), 'bos');
  const I = loadI18n(); I.setLang('en');
  assert.equal(I.t('greeting', 9, addressOf(cfg)), 'Good morning, bos.');
  settings.update({ presence: { salutation: '' } });
  cfg = settingsFrom({ presence: settings.view().presence });
  assert.equal(I.t('greeting', 9, addressOf(cfg)), 'Good morning, Maronns.');
  // Validation mirrors displayName; bad stored values sanitize to ''.
  assert.throws(() => settings.update({ presence: { salutation: 'x'.repeat(41) } }), /PRESENCE_SETTINGS_INVALID/);
  assert.equal(settingsFrom({ presence: { salutation: 'a' + String.fromCharCode(10) + 'b' } }).salutation, '');
  // The renderer resolves the address salutation-first (the one-line precedence in the adapter).
  const adapter = fs.readFileSync(path.join(__dirname, '..', 'src', 'presence', 'renderer', 'presence-adapter.js'), 'utf8');
  const line = adapter.split('\n').find(l => l.includes('config?.salutation'));
  assert.ok(line && line.indexOf('salutation') < line.indexOf('displayName'), 'adapter prefers salutation over displayName');
});

test('presence renderer ships no hard-coded personal name', () => {
  const dir = path.join(__dirname, '..', 'src', 'presence', 'renderer');
  for (const f of fs.readdirSync(dir).filter(x => /\.(js|html)$/.test(x))) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /Maronns/, f);
  }
});
