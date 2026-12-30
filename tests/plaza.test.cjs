const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { JSDOM } = require('jsdom');
const { showPlaza } = require('../plaza.js');

const doc = {
    id:'test', title:'../例子.txt', author:'甲', category:'短指令', tags:['小剧场'],
    kind:'doc', content:'  {{char}}\n<img src=x onerror="alert(1)">\n',
};
const book = {
    id:'test2', title:'示例书', kind:'worldbook', entries:[
        {name:'</summary><script>1</script>',content:'原文',enabled:false},
    ],
};
const catalog = {works:[doc,book],categories:['短指令','世界书'],latestUpdatedAt:1};

function fixture(t) {
    const {window:win} = new JSDOM('<main></main>',{url:'http://localhost'});
    t.after(()=>win.close());
    const {document:d} = win;
    const stack=[], actions=[], downloads=[], requests=[], copies=[], messages=[];
    const get = selector=>d.querySelector(selector);
    function modal(name,html) {
        const layer=d.createElement('section');
        layer.innerHTML='<header class="lj-modal-header"><button data-action="close-modal"></button>'+
            '<button data-action="close-modal" aria-label="关闭"></button></header><div class="lj-modal-content">'+html+'</div>';
        stack.push(layer);
        get('main').replaceChildren(layer);
        return layer;
    }
    const host = {
        win, modal, canReturn:true, escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
        toast:s=>messages.push(s), icon:()=>'', messageIcon:()=>'',
        downloadData:(...args)=>downloads.push(args), copyMessageText:s=>copies.push(s),
        useText:s=>actions.push(['draft',s]), importBook:(name,world)=>actions.push(['import',name,world]),
        bindBook:()=>actions.push(['binding']),
    };
    win.fetch = async url=>{
        requests.push(url);
        return {ok:true,json:async()=>catalog};
    };
    const open=()=>showPlaza(modal('指令广场',''),host);
    const hit=async selector=>{get(selector).click();await flush();};
    const search=value=>{
        const field=get('input');
        field.value=value;
        field.dispatchEvent(new win.Event('input'));
    };
    return {win,host,open,actions,get,requests,downloads,hit,copies,messages,search,stack};
}

test('list filters by author, tag and category; document stays literal and only explicit use fills the draft', async t=>{
    const f=fixture(t);
    f.open();await flush();
    assert.equal(f.get('.lj-pz-info span').textContent,'2 件作品');
    f.search('甲');assert.equal(f.get('.lj-pz-info span').textContent,'1 件作品');
    f.search('missing');assert.equal(f.get('.lj-pz-card'),null);
    f.search('小剧场');
    await f.hit('[data-category="短指令"]');
    await f.hit('.lj-pz-card');
    assert.equal(f.get('img,script'),null);
    assert.equal(f.get('.lj-pz-text').textContent,doc.content);
    await f.hit('[data-pz="copy"]');await f.hit('[data-pz="file"]');
    assert.deepEqual(f.copies,[doc.content]);
    assert.equal(f.downloads[0][1],doc.content);
    assert.match(f.downloads[0][0],/^[^/\\]+\.txt$/);
    assert.deepEqual(f.actions,[]);
    await f.hit('[data-pz="use"]');assert.deepEqual(f.actions,[['draft',doc.content]]);
    assert.equal(f.requests.length,1);
});

test('book preview is inert and entry copy, original, local import and binding are separate',async t=>{
    const f=fixture(t);
    f.open();await flush();
    await f.hit('[data-category="世界书"]');
    await f.hit('.lj-pz-card');
    assert.equal(f.get('script'),null);
    await f.hit('[data-pz="entry"]');await f.hit('[data-pz="source"]');
    await f.hit('[data-pz="file"]');await f.hit('[data-pz="copy"]');
    assert.deepEqual(f.downloads[0][1],book);
    assert.equal(f.copies[0],'原文');
    const json=JSON.parse(f.copies[1]);
    assert.equal(json.entries[0].disable,true);
    assert.deepEqual(json,f.downloads[1][1]);
    assert.deepEqual(f.actions,[]);
    await f.hit('[data-pz="use"]');assert.deepEqual(f.actions,[['import',book.title,json]]);
    await f.hit('[data-pz="bind"]');assert.deepEqual(f.actions[1],['binding']);
    assert.equal(f.requests.length,1);
});

test('a failed first load can be retried and a denied clipboard has a selectable fallback',async t=>{
    const f=fixture(t);
    const fetch=f.win.fetch;
    f.win.fetch=()=>Promise.reject(Error('offline'));
    f.open();await flush();
    assert.match(f.get('.lj-pz-results').textContent,/重试/);
    f.win.fetch=fetch;
    await f.hit('.lj-pz-refresh');
    f.host.copyMessageText=()=>Promise.reject(Error('denied'));
    await f.hit('.lj-pz-card');await f.hit('[data-pz="copy"]');
    assert.equal(f.get('textarea[readonly]').value,doc.content);
    assert.deepEqual(f.actions,[]);
});

test('opening a cached plaza renders before the update check and closing it cannot resurrect the view',async t=>{
    const f=fixture(t);
    f.win.localStorage.setItem('jianshe-plaza-v1',JSON.stringify({...catalog,checkedAt:0}));
    let resolve;
    f.win.fetch=()=>new Promise(r=>{resolve=r;});
    f.open();await flush();
    assert.ok(f.get('.lj-pz-card'));
    assert.ok(f.get('.lj-pz-refresh').disabled);
    f.stack[0].remove();
    resolve({ok:true,json:async()=>({count:2,latestUpdatedAt:1})});
    await flush();
    assert.equal(f.get('.lj-pz-card'),null);
    assert.deepEqual(f.actions,[]);
});
