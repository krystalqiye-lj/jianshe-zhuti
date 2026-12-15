'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load only the published inventory and backup helpers, without initializing the browser UI.
const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const start = source.indexOf('const stockEngine=');
const end = source.indexOf('// World resources use the active account', start);
assert.ok(start >= 0 && end > start, 'Missing theme inventory');
const {scanInventory,worldSignature} = vm.runInThisContext(
    '(() => { ' + source.slice(start, end) + ' return stockEngine; })()'
);

function fake() {
    const worlds = {world_names:['角色主书','同名附加','全局','故事','单聊','群聊','旧群','面具','无关联','待核对','保留存档','第三方','筛选','内置','存档头','旧群二','当前','额外全局'],
        selected_world_info:['全局'],world_info:{charLore:[{name:'甲',extraBooks:['同名附加']},{name:'已删',extraBooks:['待核对']}]},
        getWorldInfoSettings:()=>({world_info:{globalSelect:['额外全局']}})};
    const context = {
        characters:[{name:'甲',avatar:'甲.png',shallow:true,chat_size:1,data:{extensions:{}}},
            {name:'甲',avatar:'乙.png',chat_size:0,data:{extensions:{world:'同名附加'}}}],
        groups:[{id:'g',name:'群组',members:['甲.png'],chat_id:'g1',chats:['g1','g2'],
            chat_metadata:{world_info:'旧群'},past_metadata:{x:{world_info:'旧群二'}}}],
        powerUserSettings:{persona_descriptions:{foo:{lorebook:'面具',description:'面具隐私'}}},
        extensionSettings:{lanjiu_lumeow_ui:{stories:{'甲.png':[{world:'故事'}],'已删.png':[{world:'待核对'}]}},
            other:{worldbook:'第三方',secret:'机密'}},
        characterId:0, chatMetadata:{world_info:'当前'}
    };
    const calls = [], updates = [];
    const post = async (url,payload) => {
        calls.push([url,payload]);
        switch(url) {
            case '/api/worldinfo/list':return worlds.world_names.map(file_id => ({file_id,name:'请勿用显示名'}));
            case '/api/worldinfo/get':return {entries:{0:{content:'书籍私人内容',characterFilter:{names:payload.name==='筛选'?['甲']:[]}}}};
            case '/api/characters/all':return structuredClone(context.characters);
            case '/api/characters/get':return {name:'甲',avatar:'甲.png',data:{extensions:{world:'角色主书'},character_book:{name:'内置'}}};
            case '/api/groups/all':return structuredClone(context.groups);
            case '/api/chats/recent':return [
                {avatar:'甲.png',file_name:'1.jsonl',chat_metadata:{world_info:'单聊'},mes:'机密'},
                {group:'g',file_name:'g1.jsonl',chat_metadata:{world_info:'群聊'}},
            ];
            case '/api/characters/chats':return payload.avatar_url==='甲.png'?[{file_name:'1.jsonl'},{file_name:'2.jsonl'}]:
                payload.avatar_url==='已删.png'?[{file_name:'3.jsonl'}]:{error:true};
            case '/api/chats/get':return [{chat_metadata:{world_info:payload.file_name==='3'?'保留存档':'存档头'}},{mes:'私人聊天'}];
            case '/api/chats/group/get':return [{chat_metadata:{world_info:'群聊'}}];
            default:throw Error('unexpected write');
        }
    };
    return {worlds,context,calls,post,progress:t=>updates.push(t),updates};
}
const row = (result,name) => result.rows.find(r=>r.name===name);
test('read-only inventory, shallow cards, shared book, group history, current metadata, stale folders and no text disclosure',async()=>{
    const f=fake(), before=structuredClone(f.context);
    const r=await scanInventory(f);
    assert.deepEqual(r.issues,[]);
    assert.deepEqual(f.context,before);
    assert.equal(r.complete,true);
    assert.equal(r.counts.retainedChecks,1);
    assert.equal(r.counts.chats,3);
    assert.equal(r.counts.groupChats,2);
    assert.equal(r.counts.personas,1);
    assert.equal(r.groups[0].members[0],'甲.png');
    assert.equal(row(r,'角色主书').persistent,false);
    assert.deepEqual(row(r,'同名附加').avatars.sort(),['甲.png','乙.png'].sort());
    for(const n of ['保留存档','群聊','旧群','旧群二','全局','额外全局','面具','存档头','单聊','当前','第三方','筛选']) {
        assert.ok(row(r,n).persistent,n);
        assert.equal(row(r,n).eligible,false,n);
    }
    assert.equal(row(r,'故事').refs[0].type,'story');
    assert.equal(row(r,'无关联').eligible,true);
    assert.equal(row(r,'待核对').status,'historical');
    assert.equal(f.calls.filter(([u])=>u==='/api/chats/get').length,2);
    assert.equal(f.calls.filter(([u])=>u==='/api/chats/group/get').length,1);
    assert.ok(!f.calls.some(([u])=>/save|delete|edit|rename|create/.test(u)));
    assert.doesNotMatch(JSON.stringify(r),/机密|书籍私人内容|私人聊天|面具隐私/);
    assert.ok(f.updates.every(t=>typeof t==='string'));
});
test('missing archive ID, read error and incomplete hooks prevent actions',async()=>{
    const f=fake(), api=f.post;
    f.post=(url,p)=>url==='/api/chats/recent'?[{avatar:'甲.png'}]:url==='/api/chats/get'?Promise.reject(Error('private')):api(url,p);
    delete f.context.powerUserSettings;
    const r=await scanInventory(f);
    assert.equal(r.complete,false);
    assert.ok(r.issues.length>=3);
    assert.ok(!r.rows.some(b=>b.eligible));
    assert.equal(row(r,'无关联').status,'incomplete');
    assert.doesNotMatch(JSON.stringify(r),/private/i);
});
test('untrusted prior avatar and path-like archive names are never sent',async()=>{
    const f=fake(),api=f.post;
    f.worlds.world_info.charLore.push({name:'../bad',extraBooks:['无关联']});
    f.post=(url,p)=>url==='/api/characters/chats'?[{file_name:'../../bad.jsonl'}]:api(url,p);
    const r=await scanInventory(f);
    assert.equal(r.complete,false);
    assert.ok(!JSON.stringify(f.calls).includes('../bad'));
});
test('old server lacks directory API and no chat directory for a missing card',async()=>{
    const f=fake(),api=f.post;
    f.post=async(url,p)=>{
        if(url==='/api/worldinfo/list') throw Error('404');
        if(url==='/api/characters/chats'&&p.avatar_url==='已删.png')return {error:true};
        return api(url,p);
    };
    const r=await scanInventory(f);
    assert.deepEqual(r.issues,[]);
    assert.ok(r.limitations.length>2);
    assert.equal(row(r,'待核对').status,'historical');
});
test('simple API detects omitted archives, changed lists stop action and content signatures change',async()=>{
    const f=fake(),api=f.post;
    f.post=(url,p)=>url==='/api/worldinfo/list'?[{file_id:'新增'}]:api(url,p);
    const r=await scanInventory(f);
    assert.equal(r.complete,false);
    assert.equal(r.rows.some(x=>x.eligible),false);
    const book={entries:{1:{content:'A'}}};
    assert.equal(worldSignature(book),worldSignature(structuredClone(book)));
    assert.notEqual(worldSignature(book),worldSignature({entries:{1:{content:'B'}}}));
});
test('hybrid associations are protected even alongside a single primary owner', async()=>{
    const f=fake();
    f.worlds.world_info.charLore.push({name:'已删',extraBooks:['角色主书']});
    const r=await scanInventory(f);
    assert.ok(r.complete);
    assert.equal(row(r,'内置').status,'protected');
    assert.equal(row(r,'角色主书').persistent,true);
    assert.deepEqual(row(r,'角色主书').avatars,['甲.png']);
});

test('runtime widgets, circular references and accessors cannot break an inventory', async()=>{
    const f=fake();
    const nested = {};
    nested.self=nested;
    Object.defineProperty(nested,'element',{enumerable:true,get(){throw Error('getter executed');}});
    class QuickReplyConfig { constructor(){this.setListDom={element:this};} }
    f.context.extensionSettings.quickReplyV2={config:new QuickReplyConfig(),other:nested};
    f.context.extensionSettings.repeat={shared:nested,world_info:{data:nested}};
    nested.id='第三方';
    for (const manual of [false,true]) {
        const report=await scanInventory({...f,manual});
        assert.deepEqual(report.issues,[]);
        assert.equal(row(report,'故事').eligible,false);
        assert.equal(row(report,'无关联').eligible,true);
    }
});
test('manual removal reads only live ownership, even with unavailable archives or a missing persona', async()=>{
    const f=fake();
    const post=f.post;
    delete f.context.powerUserSettings;
    delete f.context.chatMetadata;
    delete f.context.groups;
    f.worlds.world_info.charLore.unshift(null);
    f.post=async (url,payload)=>{
        const data=await post(url,payload);
        if(url==='/api/worldinfo/get') data.originalData={name:'已删除角色'};
        return data;
    };
    const report=await scanInventory({...f,manual:true});
    assert.deepEqual(report.issues,[]);
    assert.equal(f.calls.some(([url])=>url.includes('chat')||url.includes('group')),false);
    for (const name of ['角色主书','同名附加','故事']) assert.equal(row(report,name).eligible,false,name);
    for (const name of ['无关联','待核对','内置','全局','筛选']) assert.equal(row(report,name).eligible,true,name);
    assert.equal(row(report,'全局').caution,true);
    assert.equal(row(report,'无关联').caution,false);
});
test('a deleted card, historical extra and old opening cannot block manual deletion',async()=>{
    const f=fake(),post=f.post;
    f.context.characters[0].world='无关联';
    f.post=(url,payload)=>url==='/api/characters/all'?[]:post(url,payload);
    const report=await scanInventory({...f,manual:true});
    assert.ok(report.complete);
    assert.equal(report.characters.length,0);
    for(const name of ['无关联','故事','同名附加'])assert.ok(row(report,name).eligible);
});
test('manual checks fail safely if the server cannot confirm live owners',async()=>{
    const f=fake(),post=f.post;
    f.post=(url,payload)=>url==='/api/characters/all'?Promise.reject(Error('broken')):post(url,payload);
    const r=await scanInventory({...f,manual:true});
    assert.equal(r.complete,false);
    assert.equal(r.rows.some(b=>b.eligible),false);
});
test('role removal includes main, extra and opening books once and protects owners outside the selection',async()=>{
    const start=source.indexOf('function stockPlan(');
    const end=source.indexOf('function stockValidate(',start);
    const plan=vm.runInThisContext('('+source.slice(start,end)+')');
    const f=fake();
    f.context.characters[0].world='原主书';
    f.worlds.world_names.push('原主书');
    f.worlds.world_info.charLore[0].extraBooks.push('全局');
    for(const avatars of [['甲.png'],['甲.png','乙.png']]){
        const report=await scanInventory({...f,manual:true,roleTargets:avatars});
        const names=plan(report,avatars).possible.map(r=>r.name);
        assert.deepEqual(names.sort(),['角色主书','全局','故事',...(avatars.length>1?['同名附加']:[])].sort());
        assert.ok(!names.includes('原主书'));
        assert.ok(!f.calls.some(([url,p])=>url==='/api/worldinfo/get'&&p.name==='无关联'));
    }
});

test('clears the orphaned editor field without triggering a save or touching another character or draft',()=>{
    const start=source.indexOf('function clearStaleBookField(');
    const end=source.indexOf('async function stockDeleteOne(',start);
    const clear=vm.runInThisContext('('+source.slice(start,end)+')');
    const avatar={value:'已删除.png'};
    const book={value:'原书'};
    const doc={getElementById:key=>key==='character_world'?book:avatar};
    const context={characters:[{avatar:'现有.png'}],menuType:'characters'};
    assert.equal(clear(doc,['已删除.png'],['原书'],context),true);
    assert.equal(book.value,'');
    book.value='原书';
    clear(doc,[],['原书'],context);
    assert.equal(book.value,'');
    book.value='原书';
    clear(doc,['已删除.png'],['原书'],{...context,menuType:'create'});
    assert.equal(book.value,'原书');
    avatar.value='现有.png';
    clear(doc,['已删除.png'],['原书'],{...context,characterId:0});
    assert.equal(book.value,'原书');
});
