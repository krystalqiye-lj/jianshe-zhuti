const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPlazaCache}=require('../plaza-cache.js');

const doc={id:'a',title:'示例',kind:'doc',content:'正文'};
const book={id:'b',title:'样例书',kind:'worldbook',entries:[{content:'条目'}]};
const listing=(stamp=10,works=[doc])=>({ok:true,latestUpdatedAt:stamp,count:works.length,works,categories:['指令']});
function fixture() {
    const calls=[],queue=[],disk=new Map();
    const win={
        localStorage:{getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)},
        async fetch(url,options) {
            calls.push({url,...options});
            const response=queue.shift();
            if(response instanceof Error)throw response;
            if(typeof response==='function')return response();
            return {ok:true,json:async()=>response};
        },
    };
    return {win,queue,disk,calls,paths:()=>calls.map(c=>c.url.split('/').pop())};
}

test('plaza loads once, reads locally on reopen and checks only metadata at 30 minutes', async t=>{
    t.mock.timers.enable({apis:['Date'],now:50000});
    const f=fixture(), cache=createPlazaCache(f.win);
    assert.equal(await cache.read(),null);
    assert.deepEqual(f.paths(),[]);
    f.queue.push(listing(),{ok:true,count:1,latestUpdatedAt:10});
    const [a,b]=await Promise.all([cache.refresh(),cache.refresh({force:true})]);
    assert.equal(a,b);
    assert.ok(a.changed&&a.checked);
    const reopened=createPlazaCache(f.win);
    assert.deepEqual(await reopened.read(),a.snapshot);
    t.mock.timers.tick(30*60000-1);
    assert.equal((await reopened.refresh()).checked,false);
    assert.deepEqual(f.paths(),['works']);
    t.mock.timers.tick(1);
    const check=await reopened.refresh();
    assert.equal(check.checked,true);
    assert.equal(check.changed,false);
    assert.equal(check.snapshot.checkedAt,Date.now());
    assert.equal((await createPlazaCache(f.win).refresh()).checked,false);
    assert.deepEqual(f.paths(),['works','meta']);
    for(const c of f.calls) {
        assert.match(c.url,/^https:\/\/mufy-plaza\.852015364\.workers\.dev\/api\/(meta|works)$/);
        assert.equal(c.method,'GET');
        assert.equal(c.credentials,'omit');
        assert.equal(c.referrerPolicy,'no-referrer');
        assert.equal(c.cache,'no-store');
        assert.ok(!c.headers&&!c.body);
    }
});

test('manual refresh detects edits with equal count and removals with unchanged timestamp',async()=>{
    const f=fixture(), cache=createPlazaCache(f.win);
    f.queue.push(listing(),{count:1,latestUpdatedAt:11},listing(11,[book]),
        {count:0,latestUpdatedAt:11},listing(11,[]));
    await cache.refresh();
    const a=await cache.refresh({force:true});
    assert.deepEqual(a.snapshot.works,[book]);
    const b=await cache.refresh({force:true});
    assert.deepEqual(b.snapshot.works,[]);
    assert.deepEqual(f.paths(),['works','meta','works','meta','works']);
});

test('network and incomplete response errors leave the last good snapshot and check time intact',async()=>{
    const f=fixture(),cache=createPlazaCache(f.win);
    f.queue.push(listing());
    const {snapshot}=await cache.refresh();
    for(const broken of [
        [new Error('offline')],[()=>({ok:false,status:500})],[{ok:false,count:1,latestUpdatedAt:10}],
        [{count:2,latestUpdatedAt:20},{...listing(20),count:2}],
        [{count:2,latestUpdatedAt:20},listing(20,[doc,doc])],
        [{count:1,latestUpdatedAt:20},listing(20,[{...book,entries:[null]}])],
    ]) {
        f.queue.push(...broken);
        await assert.rejects(cache.refresh({force:true}),/指令广场/);
        assert.deepEqual(await cache.read(),snapshot);
        assert.deepEqual(await createPlazaCache(f.win).read(),snapshot);
    }
});

test('stalled response aborts and frees the next retry',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const f=fixture(),cache=createPlazaCache(f.win);
    f.queue.push(()=>({ok:true,json:()=>new Promise(()=>{})}),listing());
    await cache.read();
    const attempt=cache.refresh();
    await new Promise(resolve=>setImmediate(resolve));
    t.mock.timers.tick(16000);
    await assert.rejects(attempt,/超时/);
    assert.ok(f.calls[0].signal.aborted);
    assert.equal((await cache.refresh()).snapshot.works.length,1);
});

test('independent host storage survives reload and blocked storage still allows in-memory browsing',async()=>{
    const f=fixture(),db=new Map();
    f.win.SillyTavern={libs:{localforage:{createInstance:({name})=>{
        assert.equal(name,'JianshePlaza');
        return {getItem:async k=>db.get(k),setItem:async(k,v)=>db.set(k,v)};
    }}}};
    f.queue.push(listing(), listing());
    await createPlazaCache(f.win).refresh();
    assert.equal(db.size,1);
    assert.equal(f.disk.size,0);
    assert.equal((await createPlazaCache(f.win).refresh()).checked,false);
    delete f.win.SillyTavern;
    Object.defineProperty(f.win,'localStorage',{get(){throw Error('denied');}});
    const cache=createPlazaCache(f.win);
    assert.equal((await cache.refresh()).checked,true);
    assert.equal((await cache.refresh()).checked,false);
    assert.deepEqual(f.paths(),['works','works']);
});
