'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const registry=require('../src/cli/command-registry.cjs');
const service=require('../src/cli/commands.cjs'),appearance=require('../src/cli/appearance.cjs');
test('each declared current operation has exactly one canonical registry entry',()=>{
 const expected=[...Object.keys(registry.reads),...Object.keys(service.definitions),...Object.keys(appearance.definitions),...Object.keys(registry.agent)];
  assert.equal(registry.entries.length,52);assert.deepEqual(registry.entries.map(e=>e.name).sort(),expected.sort());
 assert.equal(new Set(expected).size,expected.length);
 for(const entry of registry.entries){assert.ok(entry.handler);assert.ok(entry.authorization);assert.ok(entry.status);}
});
test('compatibility alias metadata resolves to the same handler and authority',()=>{
 for(const [alias,target] of Object.entries(registry.aliases))assert.strictEqual(registry.describe(alias),registry.describe(target));
 assert.equal(registry.describe('approve').authorization,'owner-confirmation');
 assert.equal(registry.describe('execute').authorization,'requester-session');
 assert.equal(registry.describe('tools').api,'/api/v1/console/tools');
 assert.equal(registry.describe('tools').status,'CORE_READ_ONLY');
 assert.notEqual(registry.describe('cancel').api,registry.describe('verify').api);
 assert.equal(registry.describe('plugin install'),null);
 assert.equal(registry.describe('quit').name,'exit');assert.equal(registry.describe('q').name,'exit');
  assert.equal(registry.describe('cost').name,'usage');assert.equal(registry.describe('clear').kind,'interactive');
  assert.equal(registry.describe('reload').kind,'interactive');assert.equal(registry.describe('restart').kind,'interactive');
  const {parse,parseArguments}=require('../src/cli/main.cjs');assert.deepEqual(parse('/clear'),{command:'clear'});assert.deepEqual(parse('/cost'),{command:'usage'});
  assert.deepEqual(parse('/reload'),{command:'reload'});assert.deepEqual(parse('/restart'),{command:'restart'});
  const {parseServiceCommand}=require('../src/cli/commands.cjs');
  assert.deepEqual(parseServiceCommand('/core status'),{action:'core',op:'status',mutating:false});
  assert.deepEqual(parseServiceCommand('/core restart'),{action:'core',op:'restart',mutating:true});
  for(const command of ['reload','restart'])assert.throws(()=>parseArguments(['--command',command]),/COMMAND_REQUIRES_INTERACTIVE_SESSION/);
 for(const line of ['/clearblah','clear all','/clear now'])assert.throws(()=>parse(line),/UNKNOWN_COMMAND|UNEXPECTED_ARGUMENT/);
});
test('contextual help reads canonical authority and never treats arbitrary arguments as commands',()=>{
 assert.equal(registry.contextualHelp('/help approve').command.authorization,'owner-confirmation');
 assert.strictEqual(registry.contextualHelp('? theme').command,registry.describe('themes'));
 assert.equal(registry.contextualHelp('help'),null);
 assert.equal(registry.contextualHelp('execute p 1'),null);
 assert.throws(()=>registry.contextualHelp('help plugin'),/UNKNOWN_COMMAND/);
 assert.throws(()=>registry.contextualHelp('help approve extra'),/HELP_COMMAND_NAME_REQUIRED/);
});
test('supervisor discovery is read-only hierarchy and cannot parse ON or OFF',()=>{
 const {parse}=require('../src/cli/main.cjs'),{commandChoices}=require('../src/cli/discovery.cjs');
 assert.deepEqual(parse('/supervisor status'),{command:'supervisor'});
 for(const line of ['supervisor','supervisor on','supervisor off','supervisor status extra'])assert.throws(()=>parse(line),/SUPERVISOR_STATUS_ONLY/);
 assert.deepEqual(commandChoices({supervisor:'status'},'super'),['supervisor status']);
});
