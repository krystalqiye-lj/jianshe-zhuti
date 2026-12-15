// Exercise the actual extension code with a deterministic host and no account data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
function section(a,b){
    const from=source.indexOf(a), to=source.indexOf(b,from+1);
    assert.ok(from>=0 && to>from, a);
    return source.slice(from,to);
}
const implementation = [
    section('const themeSettingsKey =','(function (frame)').replace('export function','function'),
    section('  async function activate()', '  async function handleClick('),
    section('  function rememberInstalledThemes(', '  async function start()'),
    section('  const pausedAtLoad=', '  const registerStart='),
].join('\n');
const self='third-party/jianshe-zhuti', star='third-party/xingjian-cabin';
const forest='third-party/forest-tavern', search='third-party/tavern-search-workspace';
const widget='third-party/phone', key='lanjiu_lumeow_ui';
function setup({enabled=true, disabled=[], old=null, installed=[self,star], manifests={}, save=async()=>{}}={}){
    const settings={disabledExtensions:[...disabled], [key]:{enabled,originalThemes:old}};
    const events={}, storage=new Map(), listeners=[], elements={};
    const host={extensionNames:[...installed],getExtensionManifest:id=>manifests[id]};
    const state={settings,p:settings[key],events,host,storage,reloads:0,errors:[],listeners,elements,scheduled:0};
    const ctx=()=>({extensionSettings:settings,saveSettingsDebounced(){state.scheduled++;}});
    const W={SillyTavern:{getContext:ctx},location:{reload(){state.reloads++;}},
        toastr:{error:m=>state.errors.push(m)},
        sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}};
    const D={querySelector:sel=>elements[sel]};
    const eventSource={on(t,f){events[t]=f;},removeListener(t){delete events[t];}};
    const params={themeExtensionId:self,extensionHost:host,window:W,W,D,ctx,preferences:()=>settings[key],
        eventSource,event_types:{EXTENSIONS_FIRST_LOAD:'before',EXTENSION_SETTINGS_LOADED:'after',SETTINGS_UPDATED:'saved'},
        listeners,persistThemeSwitch:()=>save(state),toast(){},$:()=>null,mount(){state.mounted=true;}};
    const api=Function(...Object.keys(params),'let extensionCatalog;\n'+implementation+
        '\nreturn {pausedAtLoad,releaseThemeSettings,pauseOtherThemes,activate,restoreTheme,saveInOrder,toggleInstalledExtension,rememberInstalledThemes,watchThemeInstalls,reloadIfThemeMounted}')(...Object.values(params));
    return Object.assign(state,api,{W,change(id,checked){
        return api.toggleInstalledExtension({dataset:{extensionToggle:id},checked});
    }});
}
test('host starts this extension before forest, cabin and the standalone workspace',()=>{
    assert.ok(manifest.loading_order<90);
    assert.ok(source.includes("const VERSION = '"+manifest.version+"'"));
    const f=setup({installed:[self,star,forest,search,widget,'regex'],disabled:[widget,forest]});
    assert.equal(f.pausedAtLoad,true);
    assert.deepEqual(f.p.originalThemes,{[star]:true,[forest]:false,[search]:true});
    assert.deepEqual(f.settings.disabledExtensions,[widget,forest,star,search]);
    assert.equal(f.pauseOtherThemes(f.settings,[star,forest,search]),false);
    f.releaseThemeSettings();
    assert.deepEqual(f.settings.disabledExtensions,[widget,forest]);
    assert.equal(f.p.enabled,false);
    assert.equal(f.p.originalThemes,null);
});
test('an upgrade retains a previous pause, newly installed themes and manual choices separately',async()=>{
    const f=setup({old:{[star]:true,[widget]:true},installed:[self,star,forest,widget],disabled:[star,widget]});
    assert.equal(f.p.originalThemes[star],true);
    await f.change(forest,false);
    await f.change(star,false);
    await f.change(star,true);
    assert.deepEqual(f.settings.disabledExtensions,[star,widget,forest]);
    f.releaseThemeSettings();
    assert.deepEqual(f.settings.disabledExtensions,[widget,forest]);
});
test('inactive or disabled Jianshe makes no automatic changes',async()=>{
    const f=setup({enabled:false});
    assert.equal(f.pausedAtLoad,false);
    assert.deepEqual(f.settings.disabledExtensions,[]);
    await f.activate();
    assert.deepEqual(f.settings.disabledExtensions,[star]);
    assert.equal(f.reloads,1);
    await f.change(self,false);
    assert.deepEqual(f.settings.disabledExtensions,[self]);
    assert.equal(f.p.enabled,false);
    const off=setup({disabled:[self]});
    assert.equal(off.pausedAtLoad,false);
    assert.deepEqual(off.settings.disabledExtensions,[self]);
});
test('manual folder names require matching theme metadata, similar extension names are ignored',()=>{
    const alias='third-party/xingjian-cabin-main', unrelated='third-party/forest-tavern-widgets';
    const f=setup({installed:[self,alias,unrelated,widget],manifests:{
        [alias]:{scenic_theme:{id:'xingjian'},js:'index.js'},
        [unrelated]:{display_name:'林间拾叶',js:'index.js'},
    }});
    assert.deepEqual(f.settings.disabledExtensions,[alias]);
    f.releaseThemeSettings();
    assert.deepEqual(f.settings.disabledExtensions,[]);
});
test('a native install is paused before the new extensions activate, once only',async()=>{
    const f=setup({installed:[self]});
    f.W.fetch=async()=>({ok:true,json:async()=>[{name:self},{name:star},{name:search}]});
    f.watchThemeInstalls();
    await f.events.before();
    assert.deepEqual(f.settings.disabledExtensions,[star,search]);
    f.host.extensionNames.push(star,search);
    await f.events.after();
    assert.equal(f.scheduled,1);
    assert.equal(f.reloads,0);
    f.listeners.forEach(fn=>fn());
    assert.deepEqual(f.events,{});
});
test('install through the theme and restore immediately before the host rescans',async()=>{
    const f=setup({installed:[self]});
    f.rememberInstalledThemes([star]);
    assert.deepEqual(f.settings.disabledExtensions,[star]);
    await f.restoreTheme();
    assert.deepEqual(f.settings.disabledExtensions,[]);
    assert.equal(f.reloads,1);
});
test('a native enable cannot undo a manual off or start a save loop',async()=>{
    const f=setup({installed:[self,star,widget],disabled:[widget]});
    f.watchThemeInstalls();
    await f.change(star,false);
    f.settings.disabledExtensions=[widget];
    f.events.saved();
    f.events.saved();
    assert.equal(f.scheduled,1);
    assert.deepEqual(f.settings.disabledExtensions,[widget,star]);
    await f.restoreTheme();
    assert.deepEqual(f.settings.disabledExtensions,[widget,star]);
    f.settings.disabledExtensions=[widget];
    f.events.saved();
    assert.deepEqual(f.settings.disabledExtensions,[widget]);
});
test('rapid toggles followed by restore serialize pending writes',async()=>{
    let count=0, busy=false;
    const f=setup({installed:[self,star,forest,search],save:async()=>{
        assert.equal(busy,false);
        busy=true;
        await new Promise(resolve=>setImmediate(resolve));
        busy=false;
        count++;
    }});
    await Promise.all([f.change(star,false),f.change(forest,false),f.saveInOrder(f.restoreTheme)]);
    assert.equal(count,3);
    assert.deepEqual(f.settings.disabledExtensions,[star,forest]);
    assert.equal(f.reloads,1);
});
test('failed saves roll back the switch and do not reload or release other themes',async()=>{
    const f=setup({save:async()=>{throw Error('offline');}});
    const input={dataset:{extensionToggle:star},checked:false};
    await assert.rejects(f.toggleInstalledExtension(input),/offline/);
    assert.equal(input.checked,true);
    assert.equal(input.disabled,false);
    assert.equal(f.p.originalThemes[star],true);
    await assert.rejects(f.saveInOrder(f.restoreTheme),/offline/);
    assert.equal(f.p.enabled,true);
    assert.deepEqual(f.settings.disabledExtensions,[star]);
    assert.equal(f.reloads,0);
});
test('card content cannot trigger a reload, a real late mount reloads at most once',async()=>{
    const f=setup();
    f.elements['#xingjian-cabin-host']={};
    assert.equal(await f.reloadIfThemeMounted(),false);
    f.elements['body > #xingjian-cabin-host']={shadowRoot:{}};
    await f.reloadIfThemeMounted();
    await f.reloadIfThemeMounted();
    assert.equal(f.reloads,1);
    assert.equal(f.errors.length,1);
    delete f.elements['body > #xingjian-cabin-host'];
    await f.reloadIfThemeMounted();
    assert.equal(f.storage.size,0);
});
