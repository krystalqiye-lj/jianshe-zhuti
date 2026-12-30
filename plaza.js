import { createPlazaCache, checkInterval } from './plaza-cache.js';
import { toTavernWorld } from './plaza-formats.js';

const caches = new WeakMap();
const asText = value => typeof value === 'string' ? value.trim() : '';
const isBook = work => work.kind === 'worldbook';
const category = work => isBook(work) ? '世界书' : asText(work.category) || '其他';
const pad = n => String(n).padStart(2,'0');
function date(value, withTime=false) {
    const d = new Date(value);
    if (!value || !Number.isFinite(d.getTime())) return '';
    const day = pad(d.getMonth()+1)+'/'+pad(d.getDate());
    return withTime ? day+' '+pad(d.getHours())+':'+pad(d.getMinutes()) : d.getFullYear()+'/'+day;
}
function fileTitle(title) {
    const safe = Array.from(title.replace(/[\\/:*?"<>|\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,'_')
        .replace(/\.(?:json|txt)$/i,'').trim()).slice(0,55).join('').replace(/^[. ]+|[. ]+$/g,'');
    return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(safe) ? '_'+safe : safe || '广场作品';
}
function prepare(layer, canReturn) {
    layer.classList.add('lj-plaza');
    // Keep the inherited back arrow for the immediately preceding dialog.
    const close = layer.querySelector('button[data-action="close-modal"][aria-label="关闭"]');
    if (canReturn && close && layer.querySelector('.lj-modal-header button') !== close) {
        close.dataset.action = 'tool-return';
        close.setAttribute('aria-label','关闭并返回聊天');
    }
    return layer.querySelector('.lj-modal-content');
}

// All remote strings are text. Never render a work as HTML, run macros or fetch embedded links.
export function showPlaza(layer, host) {
    const { win, icon, messageIcon, escapeHtml:esc } = host;
    if (!caches.has(win)) caches.set(win, createPlazaCache(win));
    const cache = caches.get(win);
    const body = prepare(layer,host.canReturn);
    body.innerHTML = '<div class="lj-pz-tools"><div class="lj-pz-search">'+icon('search')+
        '<input type="search" autocomplete="off" placeholder="作品、作者、标签" aria-label="搜索作品、作者或标签"></div>'+
        '<button type="button" class="lj-pz-refresh">'+messageIcon('retry')+'刷新</button></div>'+
        '<div class="lj-pz-tabs" role="group" aria-label="作品分类"></div>'+
        '<div class="lj-pz-info"><span></span><span role="status"></span></div>'+
        '<div class="lj-pz-results" aria-label="作品列表"></div>';
    const search = body.querySelector('input'), tabs = body.querySelector('.lj-pz-tabs');
    const refresh = body.querySelector('.lj-pz-refresh'), list = body.querySelector('.lj-pz-results');
    const count = body.querySelector('.lj-pz-info span'), status = body.querySelector('[role="status"]');
    let filter = '', works = [], snapshot, timer;

    function render(reset=false) {
        const term = search.value.trim().toLocaleLowerCase();
        const rows = works.filter(w => (!filter || category(w) === filter) && (!term ||
            [w.title,w.author,w.description,category(w),...(w.tags||[])].some(s=>asText(s).toLocaleLowerCase().includes(term))));
        count.textContent = rows.length+' 件作品';
        list.innerHTML = rows.map((w,i) => {
            const desc = asText(w.description) || (isBook(w) ?
                w.entries.map(e=>asText(e.name)).filter(Boolean).slice(0,3).join(' · ') : w.content.trim());
            const size = isBook(w) ? w.entries.length+' 条' : w.content.length+' 字';
            return '<button type="button" class="lj-pz-card" data-row="'+i+'">'+
                '<span class="lj-pz-head"><span class="lj-pz-chip'+(isBook(w)?' book':'')+'">'+
                icon(isBook(w)?'book':'plaza')+esc(category(w))+'</span><span>'+esc(asText(w.author)||'未署名')+'</span></span>'+
                '<strong>'+esc(w.title||'未命名作品')+'</strong>'+
                '<span class="lj-pz-blurb">'+esc(desc.slice(0,125))+'</span>'+
                '<span class="lj-pz-meta">'+size+'<span>'+date(w.updatedAt||w.createdAt)+'</span>'+icon('back')+'</span></button>';
        }).join('') || '<div class="lj-pz-empty">'+(works.length?'没有匹配的作品，换个分类或关键词试试。':'广场还没有作品。')+'</div>';
        list.onclick = event => {
            const button = event.target.closest('[data-row]');
            if (button) showWork(rows[button.dataset.row],host);
        };
        if (reset) list.scrollTop = 0;
    }
    function choose() {
        for (const b of tabs.children) b.setAttribute('aria-pressed',String(b.dataset.category===filter));
        render(true);
    }
    function display(data) {
        snapshot = data;
        works = [...data.works].sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0));
        const labels = new Set([...data.categories.map(asText).filter(Boolean),...works.map(category)]);
        labels.delete('全部');
        if (!labels.has(filter)) filter = '';
        tabs.innerHTML = ['',...labels].map(label=>'<button type="button" aria-pressed="'+(label===filter)+
            '" data-category="'+esc(label)+'">'+esc(label||'全部')+'</button>').join('');
        render();
    }
    search.oninput = ()=>render(true);
    tabs.onclick = event => {
        const button = event.target.closest('[data-category]');
        if (!button) return;
        filter = button.dataset.category;
        choose();
        button.scrollIntoView?.({block:'nearest',inline:'nearest'});
    };
    async function update(force=false) {
        if (!layer.isConnected || refresh.disabled) return;
        refresh.disabled = true;
        status.classList.remove('warning');
        try {
            if (!snapshot) {
                status.textContent = '正在读取作品…';
                const cached = await cache.read();
                if (!layer.isConnected) return;
                if (cached) display(cached);
            }
            status.textContent = snapshot ? '正在检查更新…' : '正在加载作品…';
            const result = await cache.refresh({force});
            if (result.snapshot.works !== snapshot?.works) display(result.snapshot);
            snapshot = result.snapshot;
            status.textContent = (force ? (result.changed?'已更新':'已是最新')+' · ' : '上次检查 ')+date(snapshot.checkedAt,true);
        } catch (e) {
            status.classList.add('warning');
            status.textContent = snapshot ? '暂时无法更新，已显示本地缓存' : '加载失败';
            if (!snapshot) list.textContent = e.message+' 点「刷新」重试。';
        } finally {
            refresh.disabled = false;
            if (layer.isConnected) {
                win.clearTimeout(timer);
                const age = Date.now()-(snapshot?.checkedAt || 0);
                timer = win.setTimeout(()=>update(), age>=0 && age<checkInterval ? checkInterval-age : checkInterval);
            }
        }
    }
    refresh.onclick = ()=>update(true);
    // A nested dialog detaches this layer. Stop checking while the list is hidden.
    const observer = new win.MutationObserver(()=>{
        if (!layer.isConnected) {
            win.clearTimeout(timer);
            observer.disconnect();
        }
    });
    function resume() {
        observer.observe(layer.parentElement,{childList:true});
        void update();
    }
    layer.addEventListener('lj-resume',resume);
    resume();
}

function showWork(work,host) {
    const { modal, icon, messageIcon, escapeHtml:esc, toast, downloadData, copyMessageText } = host;
    const book = isBook(work), name = fileTitle(work.title);
    const layer = modal('作品详情','','760px');
    const body = prepare(layer,host.canReturn);
    const tags = [...new Set(work.tags||[])].filter(t=>t && t!==category(work));
    const desc = asText(work.description);
    const meta = [asText(work.author)||'未署名', date(work.updatedAt||work.createdAt),
        book ? work.entries.length+' 条' : work.content.length+' 字'].filter(Boolean).join(' · ');
    body.innerHTML = '<div class="lj-pz-scroll"><div class="lj-pz-kinds">'+
        [category(work),...tags].map(t=>'<span>'+esc(t)+'</span>').join('')+'</div>'+
        '<h2>'+esc(work.title||'未命名作品')+'</h2><div class="lj-pz-credit">'+esc(meta)+'</div>'+
        (desc?'<p class="lj-pz-intro">'+esc(desc)+'</p>':'')+
        '<div class="lj-pz-text"></div></div>'+
        '<div class="lj-pz-actions"><button type="button" data-pz="copy">'+messageIcon('copy')+
        (book?'复制 JSON':'复制')+'</button><button type="button" data-pz="file">'+icon('download')+
        (book?'下载 JSON':'下载 TXT')+'</button><button type="button" data-pz="use">'+
        (book?'导入酒馆':'放入输入框')+'</button></div>';
    const text = body.querySelector('.lj-pz-text');
    if (book) {
        text.innerHTML = '<div class="lj-pz-bookinfo">按条目开关启用 '+work.entries.filter(e=>e.enabled!==false).length+
            ' 条 · 复制和下载使用酒馆格式<button type="button" data-pz="source">下载广场原文件</button></div>'+
            work.entries.map((entry,i)=>'<details><summary><span>'+esc(asText(entry.name)||'条目 '+(i+1))+
                '</span>'+(entry.enabled===false?'<small>已停用</small>':'')+'</summary>'+
                (Array.isArray(entry.primaryKeys)&&entry.primaryKeys.length?'<p class="lj-pz-credit">关键词　'+
                    esc(entry.primaryKeys.map(asText).filter(Boolean).join('、'))+'</p>':'')+
                '<div class="lj-pz-entry">'+esc(entry.content)+'</div>'+
                '<button type="button" data-pz="entry" data-entry="'+i+'">'+messageIcon('copy')+'复制本条</button></details>').join('');
    } else {
        text.textContent = work.content;
        text.classList.add('lj-pz-entry');
    }

    async function copy(value) {
        try {
            await copyMessageText(value);
            if (layer.isConnected) toast('已复制');
        } catch {
            if (!layer.isConnected) return;
            const view = modal('手动复制','<p>浏览器未允许自动复制，请长按选中的内容复制。</p>'+
                '<textarea readonly aria-label="复制内容"></textarea>','560px');
            const field = view.querySelector('textarea');
            field.value = value;
            field.focus();
            field.select();
        }
    }
    body.onclick = async event => {
        const button = event.target.closest('[data-pz]');
        if (!button || button.disabled || !layer.isConnected) return;
        const action = button.dataset.pz;
        try {
            if (action==='entry') return await copy(work.entries[button.dataset.entry].content);
            if (action==='source') return downloadData(name+'-广场原件.json',work);
            if (action==='bind') return await host.bindBook();
            const data = book ? toTavernWorld(work) : work.content;
            if (action==='copy') return await copy(book ? JSON.stringify(data,null,2) : data);
            if (action==='file') return downloadData(name+(book?'.json':'.txt'),data,
                book?'application/json':'text/plain;charset=utf-8');
            if (action!=='use') return;
            if (!book) return await host.useText(data);
            button.disabled = true;
            button.textContent = '导入中…';
            try {
                await host.importBook(name,data,layer);
                button.dataset.pz = 'bind';
                button.textContent = '选择绑定';
                if (layer.isConnected) toast('已导入《'+name+'》，尚未绑定角色');
            } finally {
                button.disabled = false;
                if (button.dataset.pz==='use') button.textContent = '导入酒馆';
            }
        } catch (e) {
            if (layer.isConnected) toast(e.message||'操作未完成，请稍后重试。');
        }
    };
}
