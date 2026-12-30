'use strict';
const TEST_SCRATCH = (process.env.DAMAR_TEST_SCRATCH || require('node:path').resolve(__dirname, '../../../r7r3-scratch')).replaceAll('\\', '/'); require('node:fs').mkdirSync(TEST_SCRATCH + '/oneshot-20261113-212021', { recursive: true });
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {UISettings}=require('../src/cli/ui-settings.cjs');
// Fake Core with the real Core settings validation (core-settings.cjs) behind the /cli/settings + /settings contract.
function fakeCore({online=true,attached=true}={}){
 const dir=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-core-');
 const store=require('../src/core-host/core-settings.cjs').createCoreSettings({file:path.join(dir,'core-settings.json'),isProtected:()=>false});
 const core={online,attached,writes:0,store,
  read:async()=>{if(!core.online)throw Error('CORE_UNREACHABLE');return store.cli();},
  write:async cli=>{if(!core.online)throw Error('CORE_UNREACHABLE');core.writes++;return store.update({cli}).cli;},
  canWrite:()=>core.attached};
 return core;
}
test('appearance lives in Core: defaults, Owner write through Core, nothing but core_session stored locally',async()=>{
 const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-settings-');
 const core=fakeCore(),settings=new UISettings(directory,{core});
 assert.deepEqual(await settings.sync(),{schema:1,theme:'damar-ember',animate_banner:true,language:'en',hud_position:'left'},'English is the default interface language');
 await settings.save({theme:'emerald',bannerMode:'static',api_key:'not-a-credential',sidebarEnabled:false});
 assert.deepEqual(core.store.cli().cli,{theme:'emerald',animateBanner:false,language:'en',hudPosition:'left'});
 await settings.save({hudPosition:'bottom'});
 assert.equal((await new UISettings(directory,{core}).sync()).hud_position,'bottom','a second CLI sees the same Core value');
 await assert.rejects(settings.save({hudPosition:'diagonal'}),/CLI_SETTINGS_INVALID/);
 settings.save({coreSession:directory});
 assert.deepEqual(JSON.parse(fs.readFileSync(settings.file,'utf8')),{schema:1,core_session:directory},'only the per-client pointer is local');
 core.store.update({cli:{theme:'tokyonight'}});  // e.g. changed from DAMAR Control
 assert.equal((await settings.sync()).theme,'tokyonight','Control changes reach the CLI');
});
test('Core offline: last-known values are shown read-only and nothing is written locally',async()=>{
 const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-offline-');
 const core=fakeCore(),s=new UISettings(directory,{core});
 await s.sync();await s.save({language:'en'});
 core.online=false;
 const shown=await s.sync();assert.equal(s.offline,true);assert.equal(shown.language,'en','last-known value kept');
 await assert.rejects(s.save({theme:'emerald'}),/CORE_SETTINGS_OFFLINE_READ_ONLY/);
 assert.equal(fs.existsSync(s.file),false,'no divergent local write');
 await assert.rejects(new UISettings(directory).save({theme:'emerald'}),/CORE_SETTINGS_OFFLINE_READ_ONLY/,'no Core at all is read-only too');
 const {parseAppearance,applyAppearance}=require('../src/cli/appearance.cjs'),{SettingsCenter}=require('../src/cli/settings-center.cjs');
 assert.deepEqual(parseAppearance('bahasa en'),{name:'language',value:'en'});
 assert.throws(()=>parseAppearance('language fr'),/INVALID_LANGUAGE/);
 const tui={render(){},persisted:0,persistAppearance(){this.persisted++;},settings:{}};
 assert.equal(applyAppearance(tui,{name:'language',value:'en'}).state,'APPLIED_PRIVATE_SESSION_PROFILE');assert.equal(tui.language,'en');assert.equal(tui.persisted,1);
 const saved=[];const center=new SettingsCenter(tui,{persist:async v=>saved.push(v),close(){}});
 assert.equal(center.view().fields.find(f=>f.id==='language').value,'English');
 await center.setValue('language','id');assert.equal(await center.apply({persist:true,close:true}),true);
 assert.equal(tui.language,'id','Settings language dropdown applies');assert.equal(saved.at(-1).language,'id','and Save persists it');
 const refused=new SettingsCenter({...tui,render(){}},{persist:async()=>{throw Error('CORE_SETTINGS_OFFLINE_READ_ONLY');},close(){}});
 await refused.setValue('language','en');assert.equal(await refused.apply({persist:true,close:true}),false);
 assert.match(refused.status,/CORE_SETTINGS_OFFLINE_READ_ONLY/,'offline Save reports it, never claims success');
});
test('malformed settings never fall through to original personal configuration',()=>{
 const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-settings-invalid-');
 const file=path.join(directory,'cli-ui-settings.json');fs.writeFileSync(file,'{"theme":"invented"}');
 assert.throws(()=>new UISettings(directory).load(),/INVALID_UI_SETTINGS/);
 assert.equal(fs.readFileSync(file,'utf8'),'{"theme":"invented"}');
});

test('a legacy profile language "id" (old default, written by every old save) is not imported: DAMAR starts in English',async()=>{
 const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-lang-');
 const core=fakeCore(),s=new UISettings(directory,{core});
 fs.writeFileSync(s.file,JSON.stringify({schema:1,theme:'emerald',animate_banner:true,language:'id',hud_position:'left'}));
 assert.equal(s.load().language,'en','English before Core is reachable');
 assert.equal((await s.sync()).language,'en');
 assert.deepEqual(core.store.cli().cli,{theme:'emerald',animateBanner:true,language:'en',hudPosition:'left'},'appearance imported, language left at the English default');
});
test('legacy local profile is imported into Core once, then its keys are dropped; hostile files are refused untouched',async()=>{
 const directory=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-profile-');
 const core=fakeCore(),s=new UISettings(directory,{core});
 fs.writeFileSync(s.file,JSON.stringify({schema:1,theme:'cyberpunk',animate_banner:false,language:'en',hud_position:'right',core_session:directory,provider:'offline-fixture-b',model:'damar-offline-fixture-b-mini'}));
 assert.equal(s.load().theme,'cyberpunk','before Core is reachable the legacy values are shown');
 const v=await s.sync();
 assert.deepEqual(core.store.cli().cli,{theme:'cyberpunk',animateBanner:false,language:'en',hudPosition:'right'});
 assert.deepEqual([v.provider,v.model],['offline-fixture-b','damar-offline-fixture-b-mini'],'legacy selection offered once for restore via /api/r9/provider');
 assert.deepEqual(JSON.parse(fs.readFileSync(s.file,'utf8')),{schema:1,core_session:directory});
 await s.sync();assert.equal(core.writes,1,'imported exactly once');
 const other=fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-profile2-'),s2=new UISettings(other,{core});
 fs.writeFileSync(s2.file,JSON.stringify({schema:1,theme:'emerald',animate_banner:true}));
 assert.equal((await s2.sync()).theme,'cyberpunk','Core already has values: a stale local profile never overrides them');
 assert.equal(core.writes,1);
 const detached=fakeCore({attached:false}),s3=new UISettings(fs.mkdtempSync(TEST_SCRATCH + '/oneshot-20261113-212021/ui-profile3-'),{core:detached});
 fs.writeFileSync(s3.file,JSON.stringify({schema:1,theme:'emerald',animate_banner:true}));
 await s3.sync();assert.equal(detached.store.cli().cli,null);assert.ok(JSON.parse(fs.readFileSync(s3.file,'utf8')).theme,'no session yet: legacy kept for a later import');
 core.store.recordSelection('my-router','vendor/model-a');
 const after=await s.sync();
 assert.deepEqual([after.provider,after.model],['my-router','vendor/model-a'],'Core remembers the selection accepted by /api/r9/provider');
 for(const bad of [{schema:1,theme:'emerald',animate_banner:true,provider:'x'},{schema:1,theme:'emerald',animate_banner:true,provider:'../evil',model:'m'},{schema:1,theme:'emerald',animate_banner:true,provider:'a',model:'m',api_key:'k'}]){
  fs.writeFileSync(s.file,JSON.stringify(bad));assert.throws(()=>new UISettings(directory).load(),/INVALID_UI_SETTINGS/);
  assert.equal(fs.readFileSync(s.file,'utf8'),JSON.stringify(bad));
 }
});
test('beginner recovery: unknown commands get closest suggestions and known errors get a next step',()=>{
 const {withHint,suggest,parseArguments}=require('../src/cli/main.cjs');
 assert.ok(suggest('setings').includes('settings'));assert.ok(suggest('modle').includes('model'));
 assert.match(withHint(Error('UNKNOWN_COMMAND: use help'),'/conect openrouter'),/Did you mean: .*\/connect/);
 assert.match(withHint(Error('EXPLICIT_PRIVATE_SESSION_REQUIRED')),/START_DAMAR_CORE\.ps1/);
 assert.equal(withHint(Error('internal secret path C:\\x')),'CLI_FAILED: check runtime and private session; diagnostic details suppressed');
 assert.throws(()=>parseArguments(['--profile',require('node:path').join(require('node:os').homedir(),'.damar')]),/PRIVATE_PROFILE_PATH_REFUSED/);
 assert.throws(()=>parseArguments(['--profile','relative/dir']),/PRIVATE_PROFILE_PATH_REFUSED/);
});
test('reloadProfile reapplies saved appearance only and leaves provider/model state untouched',()=>{
 const {reloadProfile}=require('../src/cli/main.cjs'),seen=[];
 const rl={theme:'old',bannerMode:'static',language:'en',hudPosition:'left',provider:'my-router',model:'unapproved-model',render(){seen.push('render');},settings:{load:()=>({schema:1,theme:'emerald',animate_banner:true,language:'id',hud_position:'bottom',provider:'my-router',model:'saved-model'})}};
 const saved=reloadProfile(rl);
 assert.equal(rl.theme,'emerald');assert.equal(rl.bannerMode,'flame');assert.equal(rl.language,'id');assert.equal(rl.hudPosition,'bottom');
 assert.equal(rl.provider,'my-router');assert.equal(rl.model,'unapproved-model');assert.equal(seen.length,1);
 assert.match(rl.notice,/Provider dan model tidak diubah/);assert.equal(saved.model,'saved-model');
 assert.throws(()=>reloadProfile({}),/PRIVATE_PROFILE_REQUIRED/);
});
