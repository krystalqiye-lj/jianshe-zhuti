const test = require('node:test');
const assert = require('node:assert/strict');
const { toTavernWorld } = require('../plaza-formats.js');

test('plaza worldbook preserves entry switches, prompt placement, priority and separate display order', () => {
    const work = {kind:'worldbook', scanDepth:2, activeEntries:99, entries:[
        {uid:9, name:'常驻', content:'{{char}}\n原文', type:0, enabled:false, position:2, depth:0,
            role:1, priority:987, probability:0, sortOrder:0, excludeRecursion:true, preventRecursion:true,
            extraFields:{_stBackup:{selective:false, group:'分组', groupWeight:70, sticky:0, cooldown:4, delay:2, automationId:'no'}}},
        {uid:3, name:'触发', content:'文字', type:1, enabled:true, position:1, priority:0, sortOrder:1,
            primaryKeys:['关键词'], secondaryKeys:['辅助词'], selectiveLogic:3},
    ]};
    const before = structuredClone(work);
    const {entries} = JSON.parse(JSON.stringify(toTavernWorld(work)));
    const a = entries[9], b = entries[3];
    assert.deepEqual([a.uid,a.comment,a.content,a.disable,a.constant,a.selective],[9,'常驻','{{char}}\n原文',true,true,false]);
    assert.deepEqual([a.position,a.depth,a.role,a.order,a.probability,a.displayIndex],[4,0,1,987,0,0]);
    assert.deepEqual([a.scanDepth,a.preventRecursion,a.excludeRecursion],[2,true,true]);
    assert.deepEqual([a.sticky,a.cooldown,a.delay,a.group,a.groupWeight],[0,4,2,'分组',70]);
    assert.equal(a.automationId,undefined);
    assert.deepEqual([b.disable,b.constant,b.selective,b.selectiveLogic,b.order,b.position,b.displayIndex],[false,false,true,3,0,1,1]);
    assert.deepEqual([b.key,b.keysecondary],[['关键词'],['辅助词']]);
    assert.deepEqual(work,before);
});

test('plaza malformed or repeated IDs cannot overwrite entries, including later valid IDs', () => {
    const entries = [null,0,0,'__proto__',1].map((uid,i) => ({uid,content:String(i)}));
    const result = toTavernWorld({kind:'worldbook',entries}).entries;
    assert.equal(result[0].content,'1');
    assert.equal(result[1].content,'4');
    assert.equal(Object.keys(result).length,entries.length);
    assert.ok(Object.values(result).every(item=>result[item.uid]===item));
});

test('plaza refuses empty or incomplete worldbook downloads instead of dropping entries', () => {
    assert.throws(()=>toTavernWorld({kind:'doc'}),/没有可下载/);
    assert.throws(()=>toTavernWorld({kind:'worldbook',entries:[]}),/没有可下载/);
    assert.throws(()=>toTavernWorld({kind:'worldbook',entries:[{content:'可以'},null]}),/第 2 条/);
});
