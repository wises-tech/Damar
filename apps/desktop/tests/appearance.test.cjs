'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseAppearance,applyAppearance,themes,legacyThemes}=require('../src/cli/appearance.cjs');
test('original appearance commands validate strict values and aliases share canonical parse',()=>{
 assert.deepEqual(parseAppearance('/theme emerald'),parseAppearance('/themes emerald'));
 assert.deepEqual(parseAppearance('/expand'),parseAppearance('/details'));
 assert.equal(themes.length,5);assert.deepEqual(themes,['damar-ember','damar-holo','cyberpunk','tokyonight','emerald']);
 assert.deepEqual(legacyThemes,['codex-dark']);assert.deepEqual(parseAppearance('/themes codex-dark'),{name:'themes',value:'codex-dark'});
 for(const command of ['themes invented','banner blink','sidebar yes','details all','banner static extra'])assert.throws(()=>parseAppearance(command));
 assert.equal(parseAppearance('execute plan 1'),null);
});
test('native settings opens the six-card form; appearance controls apply on Apply; buttons run canonical read-only commands',async()=>{
 const lines=[];const tui={theme:'damar-ember',bannerMode:'flame',sidebarEnabled:true,details:false,language:'en',render(){},emit(n,v){if(n==='line')lines.push(v);}};
 assert.equal(parseAppearance('/settings').name,'settings');const opened=applyAppearance(tui,parseAppearance('/settings'));
 assert.equal(opened.state,'OPENED_NATIVE_SETTINGS');assert.equal(opened.cards.length,6);assert.equal(tui.pick,null);
 const c=tui.settingsCenter;await c.load();
 assert.match(c.status,/EXPLICIT_PRIVATE_SESSION_REQUIRED/,'no Core session: Core-backed fields stay disabled with the reason');
 assert.equal(c.view().fields.find(f=>f.id==='provider').disabled,true);
 await c.setValue('flame',false);await c.setValue('sidebar',false);await c.setValue('details',true);await c.setValue('theme','emerald');
 assert.equal(tui.bannerMode,'flame','draft only');
 assert.equal(await c.apply(),true);
 assert.deepEqual([tui.bannerMode,tui.sidebarEnabled,tui.details,tui.theme],['static',false,true,'emerald']);
 const {parseServiceCommand}=require('../src/cli/commands.cjs'),{parse}=require('../src/cli/main.cjs'),{localCommand}=require('../src/cli/agent-turn.cjs');
 const parses=command=>{try{return !!(parseServiceCommand(command)||parse(command));}catch{return !!localCommand(command);}};
 const buttons=c.fields().filter(f=>f.command);assert.ok(buttons.length>=7);
 for(const f of buttons)assert.ok(parses(f.command),f.command);
 assert.ok(buttons.every(f=>!/\b(run|use|cancel|approve|execute)\b/.test(f.command)),'Settings buttons never issue a mutation');
 await c.activate(buttons.find(f=>f.command==='mcp list'));
 assert.deepEqual(lines,['mcp list']);assert.equal(tui.settingsCenter,null,'running a command closes Settings first');
});
test('appearance settings are session-only native fields and original palette picker',()=>{
 const tui={render(){}};
 for(const theme of themes){applyAppearance(tui,parseAppearance('themes '+theme));assert.equal(tui.theme,theme);}
 applyAppearance(tui,parseAppearance('banner static'));assert.equal(tui.bannerMode,'static');
 applyAppearance(tui,parseAppearance('sidebar off'));assert.equal(tui.sidebarEnabled,false);
 applyAppearance(tui,parseAppearance('details'));assert.equal(tui.details,true);
 applyAppearance(tui,parseAppearance('themes'));assert.equal(tui.pick.kind,'theme');assert.deepEqual(tui.pick.choices,themes);
});
