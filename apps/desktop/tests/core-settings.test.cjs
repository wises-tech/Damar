'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createCoreSettings } = require('../src/core-host/core-settings.cjs');
test('Core settings persist profiles and directory grants, pin plugin trust, and route only enabled skills', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-core-settings-')), workspace = path.join(dir, 'workspace'), extra = path.join(dir, 'extra');
  fs.mkdirSync(workspace); fs.mkdirSync(extra);
  const file = path.join(dir, 'settings.json');
  try {
    const settings = createCoreSettings({ file, isProtected: p => p === path.join(dir, 'protected') });
    assert.equal(settings.autonomy(), 'mandat', 'canonical autonomy default');
    assert.throws(() => settings.update({ extraDirs: [path.parse(dir).root] }), /EXTRA_DIR_DRIVE_ROOT/);
    settings.update({ autonomy: 'workspace-auto', extraDirs: [extra], skills: { routing: 'auto' } });
    const plugin = path.join(workspace, '.damar', 'plugins', 'safe'); fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ tool: { command: 'node', entry: 'index.js' } }));
    fs.writeFileSync(path.join(plugin, 'index.js'), 'module.exports = 1;');
    const key = settings.plugins(workspace)[0].key; settings.trustPlugin(workspace, key, true);
    assert.equal(settings.plugins(workspace)[0].trusted, true);
    assert.equal(settings.pluginSnapshot(workspace, key).files.length, 2, 'trusted snapshot includes manifest and entry');
    const helper = path.join(plugin, 'helper.js'); fs.writeFileSync(helper, 'module.exports = "safe";');
    assert.equal(settings.plugins(workspace)[0].trusted, false, 'adding an adjacent dependency invalidates the whole-tree digest');
    assert.throws(() => settings.pluginSnapshot(workspace, key), /PLUGIN_TAMPERED_OR_CHANGED/);
    settings.trustPlugin(workspace, key, true);
    assert.equal(settings.pluginSnapshot(workspace, key).files.length, 3);
    fs.writeFileSync(helper, 'module.exports = "tampered";');
    assert.equal(settings.plugins(workspace)[0].trusted, false, 'tampering with a non-entry dependency is detected');
    settings.trustPlugin(workspace, key, true);
    fs.writeFileSync(path.join(plugin, 'index.js'), 'module.exports = 2;');
    assert.equal(settings.plugins(workspace)[0].trusted, false);
    const skill = path.join(workspace, '.damar', 'skills', 'example'); fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: example\ndescription: test\ntriggers: inspect, review\n---\nRead the files.');
    assert.equal(settings.route(workspace, 'Please inspect this').length, 1);
    settings.update({ skills: { routing: 'off' } }); assert.equal(settings.route(workspace, 'Please inspect this').length, 0);
    const restored = createCoreSettings({ file, isProtected: () => false });
    assert.equal(restored.autonomy(), 'workspace-auto', 'legacy stored value persists');
    assert.equal(require('../src/core-host/agent-turns.cjs').gateMode(restored.autonomy()), 'mandat', 'legacy resolves to mandat at the broker'); assert.deepEqual(restored.extraDirs(), [extra]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
