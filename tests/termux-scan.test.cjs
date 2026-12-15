'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const parent = path.resolve(__dirname,'..');

function block(type,bytes) {
    const buf=Buffer.alloc(12+bytes.length);
    buf.writeUInt32BE(bytes.length); buf.write(type,4); bytes.copy(buf,8);
    let sum = -1;
    for (const v of buf.subarray(4,-4)) {
        sum ^= v;
        for(let i=0;i<8;i++) sum = (sum>>>1)^((sum&1)?0xedb88320:0);
    }
    buf.writeUInt32BE((~sum)>>>0,buf.length-4);
    return buf;
}
function png(tags) {
    const chunks = Object.entries(tags).map(([k,v])=>{
        const json = JSON.stringify({data:{name:'同名卡',extensions:{world:v}}});
        return block('tEXt',Buffer.from(k+'\0'+Buffer.from(json).toString('base64')));
    });
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), ...chunks, block('IEND',Buffer.alloc(0))]);
}
function fingerprint(dir) {
    const hashes = {};
    for (const f of fs.readdirSync(dir,{withFileTypes:true})) {
        const p = path.join(dir,f.name);
        hashes[f.name] = f.isDirectory() ? fingerprint(p) : createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
    return hashes;
}
function make(t) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(),'st-inventory-'));
    t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
    const root = path.join(home,'SillyTavern'), p=path.join(root,'data','账户 A');
    for(const sub of ['worlds','characters','groups','group chats','chats'])
        fs.mkdirSync(path.join(p,sub),{recursive:true});
    const script = path.join(home,'termux-scan.cjs');
    fs.copyFileSync(path.join(parent,'tools/termux-scan.cjs'),script);
    const put = (f,d)=>{
        const name=path.join(p,f);
        fs.mkdirSync(path.dirname(name),{recursive:true});
        fs.writeFileSync(name,typeof d === 'string' || Buffer.isBuffer(d) ? d : JSON.stringify(d));
    };
    const settings={
        world_info_settings:{world_info:{globalSelect:['全'],charLore:[{name:'甲',extraBooks:['副']},{name:'失联',extraBooks:['旧']}]}},
        world_info:'旧全',
        power_user:{persona_descriptions:{p:{lorebook:'人设',description:'private'}},persona_description_lorebook:'当前'},
        extension_settings:{lanjiu_lumeow_ui:{stories:{'甲.png':{0:{world:'序'}}}},other:{token:'private',worldbook_name:'扩展'}}
    };
    put('settings.json',settings);
    put('characters/甲.png',png({chara:'二'}));
    put('characters/乙.png',png({chara:'被覆盖',ccv3:'三'}));
    for(const name of ['全','副','旧','旧全','人设','当前','序','扩展','二','被覆盖','三','孤单','孤群','旧群','历史群','现存','匿名','中断'])
        put('worlds/'+name+'.json',{entries:{0:{content:'private'}}});
    const chat=(f,w)=>put(f+'.jsonl','\uFEFF'+JSON.stringify({chat_metadata:{world_info:w}})+'\r\n{private invalid body');
    chat('chats/已删/private','孤单'); chat('chats/甲/a','现存'); chat('chats/direct','匿名');
    chat('group chats/missing','孤群'); chat('group chats/linked','中断');
    put('groups/current.json',{id:1,chats:['linked'],members:['甲.png'],chat_metadata:{world_info:'旧群'},past_metadata:{previous:{world_info:'历史群'}}});
    const run=(args=[], cwd=root)=> {
        const r=spawnSync(process.execPath,[script,...args],{cwd,env:{...process.env, HOME:home},encoding:'utf8'});
        if (args.includes('--protect') && r.status !== 0) {
            assert.equal(r.stdout,'');
            assert.match(r.stderr,/检查未完成/);
        } else assert.equal(r.stderr,'');
        assert.doesNotMatch(r.stdout+r.stderr,/private|\u001b/);
        return r;
    };
    return {run,put,p,root,home};
}
test('all headers including orphan/anonymous chats, PNG v2 and v3, global, persona, opening, old groups, no writes',t=>{
    const {run,home}=make(t),before=fingerprint(home);
    const r=run([],home);
    assert.equal(r.status,0,r.stdout);
    assert.deepEqual(fingerprint(home),before);
    assert.match(r.stdout,/单聊 3 份（无对应角色 2），群聊 2 份（未登记 1）/);
    for(const [k,kind] of Object.entries({全:'全局',副:'角色附加书',旧全:'全局',人设:'面具',当前:'面具',序:'开场故事',二:'角色主书',三:'角色主书',孤单:'单聊',匿名:'单聊',现存:'单聊',孤群:'群聊',旧群:'群聊',历史群:'群聊',中断:'群聊'}))
        assert.ok(r.stdout.includes('《'+k+'》 1 条 · '+kind),r.stdout);
    assert.match(r.stdout,/未找到绑定，需核实来源（1 本）\n  《被覆盖》/);
    assert.match(r.stdout,/有旧角色线索，需核实（1 本）\n  《旧》/);
    assert.match(r.stdout,/其他关联线索，保留（1 本）\n  《扩展》/);
});
test('multi-user requires profile or explicit user, no traversal or symlink profiles',t=>{
    const {run,put,p,home,root}=make(t);
    put('../B/settings.json',{});
    const r=run(); assert.equal(r.status,2);assert.match(r.stdout,/多个账户/);assert.doesNotMatch(r.stdout,/角色主书/);
    assert.equal(run(['--user','账户 A']).status,0);
    assert.equal(run(['--root',root,'--user','账户 A'],home).status,0);
    assert.equal(run(['--profile',p]).status,0);
    assert.equal(run(['--user','../账户 A']).status,2);
    const link=path.join(home,'alias');fs.symlinkSync(path.join(root,'data'),link);
    assert.equal(run(['--profile',path.join(link,'账户 A')]).status,2);
});
test('invalid PNG text checksum, broken world or chat, ignores links, never prints private fields',t=>{
    const {run,put,p}=make(t);
    const bad=png({chara:'二'});bad[24]^=1;
    put('characters/坏.png',bad);
    put('chats/坏/a.jsonl','{private}');
    put('worlds/异常.json','{private}');
    fs.symlinkSync(path.join(p,'worlds','全.json'),path.join(p,'worlds','linked.json'));
    const r=run();assert.equal(r.status,2,r.stdout);
    for(const label of ['角色目录或角色卡异常','世界书目录或文件异常','单聊目录或存档头异常','暂时全部保留'])
        assert.ok(r.stdout.includes(label),r.stdout);
    assert.doesNotMatch(r.stdout,/有旧角色线索|未找到绑定，需核实来源/);
});
test('detects missing registered group chats and unsafe book names do not control terminal',t=>{
    const {run,put}=make(t);
    put('groups/lost.json',{id:'lost',chats:['lost']});
    put('worlds/书\u001b[31m.json',{entries:[]});
    const r=run();assert.equal(r.status,2,r.stdout);
    assert.match(r.stdout,/检查不完整/);
});
test('--protect JSON keeps orphan bindings, shares signatures and exposes no unrelated data',t=>{
    const {run,home,p,put}=make(t), before=fingerprint(home);
    const r=run(['--profile',p,'--protect']);
    assert.equal(r.status,0,r.stderr);
    assert.deepEqual(fingerprint(home),before);
    const data=JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(data),['format','books']);
    assert.equal(data.format,'js-world-protect-1');
    assert.equal(new Set(data.books.map(x=>x.name)).size,18);
    for (const row of data.books) {
        assert.deepEqual(row,{name:row.name,signature:'39.599450189.2195641764',keep:!['旧','被覆盖'].includes(row.name)});
    }
    assert.doesNotMatch(r.stdout,/已删|失联|同名卡|\.png|账户 A/);
    put('worlds/孤群.json',{entries:{1:{content:'private'}}});
    const other=run(['--protect','--user','账户 A']);
    assert.equal(other.status,0,other.stderr);
    const orphan=JSON.parse(other.stdout).books.find(x=>x.name==='孤群');
    assert.equal(orphan.keep,true);
    assert.notEqual(orphan.signature,'39.599450189.2195641764');
});
test('--protect never emits stdout on bad arguments, missing data or incomplete scans',t=>{
    const {run,put}=make(t);
    for(const args of [['--help'],['--user'],['--profile','noSuchFolder'],['--protect']])
        assert.equal(run(['--protect',...args]).status,2);
    put('chats/失联/b.jsonl','private');
    assert.equal(run(['--protect']).status,2);
    put('chats/失联/b.jsonl',{mes:'private'});
    assert.equal(run(['--protect']).status,2);
    put('chats/失联/b.jsonl',{chat_metadata:{}});
    put('worlds/旧.json','private');
    assert.equal(run(['--protect']).status,2);
    put('settings.json','private');
    assert.equal(run(['--protect']).status,2);
});
