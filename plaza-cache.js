const base='https://mufy-plaza.852015364.workers.dev/api/';
const key='jianshe-plaza-v1';
export const checkInterval=30*60*1000;
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
const strings=a=>Array.isArray(a)&&a.every(s=>typeof s==='string');
class PlazaError extends Error {}

function isCatalog(data) {
    if(!validTime(data?.latestUpdatedAt)||!strings(data.categories)||!Array.isArray(data.works))return false;
    if(data.count!==undefined&&data.count!==data.works.length)return false;
    const ids=new Set();
    for(const w of data.works) {
        if(!w||typeof w.id!=='string'||!w.id||ids.has(w.id)||typeof w.title!=='string')return false;
        ids.add(w.id);
        if(w.tags!=null&&!strings(w.tags))return false;
        if(w.kind==='doc'&&typeof w.content==='string')continue;
        if(w.kind==='worldbook'&&Array.isArray(w.entries)&&w.entries.every(e=>typeof e?.content==='string'))continue;
        return false;
    }
    return true;
}

// Bound both storage and network waits, including stalled JSON bodies.
async function limited(task,ms) {
    let timer;
    try {
        return await Promise.race([task,new Promise((_,reject)=>{
            timer=setTimeout(()=>reject(new PlazaError('读取指令广场超时，请稍后重试。')),ms);
        })]);
    } finally { clearTimeout(timer); }
}

async function get(win,path) {
    const controller=new (win.AbortController||AbortController)();
    try {
        const data=await limited((async()=>{
            const res=await win.fetch(base+path,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',
                redirect:'error',cache:'no-store',signal:controller.signal});
            if(!res.ok)throw new PlazaError('指令广场暂时不可用（'+res.status+'），请稍后重试。');
            return res.json();
        })(),15000);
        if(!data||data.ok===false||!validTime(data.latestUpdatedAt)||
            (path==='meta'?!validTime(data.count):!isCatalog(data)))throw new PlazaError('指令广场返回的数据不完整，请稍后重试。');
        return data;
    } catch(e) {
        controller.abort();
        if(e instanceof PlazaError)throw e;
        throw Error('无法读取指令广场，请检查网络后重试。');
    }
}

export function createPlazaCache(win) {
    // Use the host's IndexedDB adapter in a separate database. Only the public catalog is stored.
    let store;
    try {
        const lib=win.SillyTavern?.libs?.localforage||win.localforage;
        store=lib?.createInstance({name:'JianshePlaza'});
    } catch { /* Some WebViews block browser storage. */ }
    let current, pending;
    async function load() {
        let cached, fallback;
        if(store)try { cached=await limited(store.getItem(key),2000); } catch { /* try localStorage */ }
        try { fallback=JSON.parse(win.localStorage.getItem(key)); } catch { /* no usable copy */ }
        return [cached,fallback].filter(s=>validTime(s?.checkedAt)&&isCatalog(s))
            .sort((a,b)=>b.checkedAt-a.checkedAt)[0]||null;
    }
    const read=()=>current??=load();

    async function save(snapshot) {
        current=Promise.resolve(snapshot);
        if(store)try {
            await limited(store.setItem(key,snapshot),2000);
            try { win.localStorage.removeItem(key); } catch { /* optional fallback */ }
            return;
        } catch { /* The main store may be unavailable or full. */ }
        try { win.localStorage.setItem(key,JSON.stringify(snapshot)); } catch { /* keep the in-memory copy */ }
    }

    async function update(previous) {
        if(previous) {
            const meta=await get(win,'meta');
            if(meta.count===previous.works.length&&meta.latestUpdatedAt===previous.latestUpdatedAt) {
                const snapshot={...previous,checkedAt:Date.now()};
                await save(snapshot);
                return {snapshot,changed:false,checked:true};
            }
        }
        const {works,categories,latestUpdatedAt}=await get(win,'works');
        const snapshot={works,categories,latestUpdatedAt,checkedAt:Date.now()};
        await save(snapshot);
        return {snapshot,changed:true,checked:true};
    }

    async function refresh({force=false}={}) {
        const snapshot=await read();
        if(pending)return pending;
        const age=snapshot&&Date.now()-snapshot.checkedAt;
        if(!force&&snapshot&&age>=0&&age<checkInterval)return {snapshot,changed:false,checked:false};
        pending=update(snapshot).finally(()=>{pending=null;});
        return pending;
    }
    return {read,refresh};
}
