// Adapted from krystalqiye-lj/tavern-search-workspace (AGPL-3.0).
import { convertCharacterBook } from '/scripts/world-info.js';
import { requestFile } from './resource-store.js';
import { refreshImport } from './import-refresh.js';
export { requestFile };

const names = {
    card:'角色卡', patch:'角色修复包', world:'世界书', regex:'正则规则', openai:'聊天补全预设',
    textgen:'文本生成预设', novel:'NovelAI 预设', kobold:'Kobold 预设', instruct:'指令模板',
    context:'上下文模板', sysprompt:'系统提示词', reasoning:'推理模板', theme:'外观主题',
    quick:'快捷回复集', unknown:'无法识别',
};
const cardFields = {
    name:'角色名',description:'角色描述',personality:'性格',scenario:'场景',first_mes:'开场白',
    mes_example:'示例对话',creator_notes:'作者备注',system_prompt:'系统提示词',post_history_instructions:'历史记录后指令',
    alternate_greetings:'备用开场白',tags:'标签',creator:'作者',character_version:'版本',extensions:'扩展设置',
    character_book:'角色世界书',group_only_greetings:'群聊开场白',nickname:'昵称',assets:'附件',
};
function fieldName(path) {
    const [field,...keys] = String(path).replace(/^\/(?:data\/)?/,'').split('/');
    const title = Object.hasOwn(cardFields,field) ? cardFields[field] : field;
    return keys.length ? title+' / '+keys.join('/') : title;
}
const nextSteps = {
    card:['roles','查看角色','在角色库选择这张卡，就能开始聊天。'],
    world:['world','打开世界书','把这本书绑定到角色，或设为所有聊天共用。'],
    regex:['regex','查看正则','切换聊天或刷新页面后，可在正则面板查看规则。'],
    quick:['quick','管理快捷回复','选择回复集，再设置使用它的角色或聊天。'],
    openai:['preset','打开预设库','在预设库选择这份预设。纯参数预设可在连接设置中选择。'],
    theme:['users','界面与阅读','刷新页面后，在主题设置里选择新外观。'],
};
const el = (tag,text='',className='') => Object.assign(document.createElement(tag), { textContent:text, className });
function btn(text,fn,primary=false) {
    const button = el('button', text, primary ? 'lj-primary' : 'lj-soft');
    button.type = 'button';
    button.addEventListener('click', fn);
    return button;
}
function summary(item) {
    const s = item.summary;
    if (item.companion) return '随「'+item.companion+'」提供，可单独导入或跳过。';
    if (item.fields) {
        const fields = [...new Set(item.fields.map(fieldName))];
        return '涉及'+fields.slice(0,16).join('、')+(fields.length>16 ? '等 '+fields.length+' 项' : '');
    }
    if (s?.replies != null) return s.replies+' 条快捷回复';
    if (s?.prompts != null) return s.prompts+' 条提示词';
    if (!s) return '';
    return [s.version && '版本 '+s.version, s.entries != null && s.entries+' 条世界书条目',
        s.rules && s.rules+' 条角色正则', s.greetings && s.greetings+' 个备用开场'].filter(Boolean).join(' · ');
}
function nextStep(kind) {
    if (nextSteps[kind]) return nextSteps[kind];
    return ['context','instruct','reasoning','sysprompt'].includes(kind)
        ? ['format','设置消息格式','在消息格式中选择刚导入的模板。']
        : ['generation','查看生成选项','切换到匹配的接口后，再选择这份预设。'];
}
function message(error) {
    return error instanceof TypeError && /fetch|network/i.test(error.message)
        ? '暂时无法连接酒馆，请检查连接后重试。' : error.message || '处理失败，请重试。';
}

export function mountImporter(main, {go, refresh, notify} = {}) {
    const area = el('section','','lj-import');
    const choose = el('input');
    choose.type = 'file';
    choose.multiple = true;
    choose.hidden = true;
    choose.accept = '.png,.json,image/png,application/json';
    choose.setAttribute('aria-label', '选择酒馆资料');
    const pick = btn('选择文件', () => choose.click(), true);
    const drop = el('div','','lj-import-drop');
    drop.append(pick, el('span','支持多选或拖放，单个文件最多 32 MB。'));
    const tip = el('p','支持 PNG 角色卡，以及 JSON 格式的角色卡、世界书、预设、正则、快捷回复和角色修复包。','lj-import-note');
    const live = el('div','','lj-import-live');
    live.setAttribute('role','status');
    const list = el('div','','lj-import-list');
    area.append(choose, drop, tip, live, list);
    main.append(area);
    let saved = 0, skipped = 0, pending = 0, busy = 0;
    function status() {
        live.textContent = busy ? '正在识别文件并对比已有资料…' :
            [pending && '待确认 '+pending+' 项', saved && '已保存 '+saved+' 项', skipped && '已跳过 '+skipped+' 项'].filter(Boolean).join(' · ');
    }
    function finish(row, text, out, fresh) {
        row.replaceChildren(el('strong',text));
        row.classList.add('lj-import-done');
        pending--;
        if (out) {
            saved++;
            const [route,action,hint] = nextStep(out.kind);
            const delayed = !fresh && !['theme','regex'].includes(out.kind);
            row.append(el('p', delayed ? '资料已写入酒馆。请刷新页面后查看。' : hint));
            const actions = el('div','','lj-import-actions');
            if (go) actions.append(btn(action,()=>go(route)));
            if (!fresh) actions.append(btn('刷新页面',()=>{
                if (busy || list.querySelector('fieldset:disabled')) return notify?.('还有资料正在处理，请稍后刷新。');
                if (window.confirm('刷新会清空待确认的文件和未保存的输入。确定刷新酒馆吗？')) location.reload();
            }));
            row.append(actions);
        } else skipped++;
        status();
    }
    function errorRow(file, reason) {
        const row = el('article','','lj-import-card lj-import-error');
        row.append(el('strong',file.name),el('p',reason));
        list.append(row);
        skipped++;
    }
    async function addFiles(files) {
        if (!files.length) return;
        busy++;
        status();
        const lists = new Map();
        for (const file of files) {
            try {
                const items = await requestFile('inspect', file, {lists});
                for (const [index,info] of items.entries()) {
                    if (info.kind === 'book') {
                        const converted = new File([JSON.stringify(convertCharacterBook(info.book))],info.name+'.json',{type:'application/json'});
                        const [world] = await requestFile('inspect',converted,{lists});
                        review(converted,0,world,file.name);
                    } else review(file,index,info,file.name);
                }
            } catch (e) { errorRow(file,message(e)); }
        }
        busy--;
        status();
    }
    choose.onchange = () => { const files = [...choose.files]; choose.value = ''; addFiles(files); };
    drop.ondragover = e => { e.preventDefault(); e.stopPropagation(); drop.dataset.over = ''; };
    drop.ondragleave = () => delete drop.dataset.over;
    drop.ondrop = e => {
        e.preventDefault();
        e.stopPropagation();
        delete drop.dataset.over;
        addFiles([...e.dataTransfer.files]);
    };

    function review(file,index,info,filename) {
        const row = el('article','','lj-import-card');
        list.append(row);
        let item = info, scope = '', version = 0;
        row.append(el('small',names[item.kind]||'资料'),el('h3',item.name),el('p',filename,'lj-import-note'));
        const detail = summary(item);
        if (detail) row.append(el('p',detail));
        if (item.kind === 'unknown') {
            row.classList.add('lj-import-error');
            row.append(el('p','没有找到可识别的酒馆资料，已跳过此项。'));
            skipped++;
            return;
        }
        pending++;
        const patch = item.kind === 'patch';
        const form = el('fieldset'), match = el('p','','lj-import-match'), actions = el('div','','lj-import-actions');
        form.setAttribute('aria-label','选择导入方式');
        match.setAttribute('role','status');
        const select = el('select'), ctx = SillyTavern.getContext(), card = ctx.characters[ctx.characterId];
        if (item.kind === 'regex' && card && !ctx.groupId) {
            const label = el('label','保存位置'), where = el('select');
            where.add(new Option('全局正则',''));
            where.add(new Option('角色 · '+card.name,card.avatar));
            label.append(where);
            form.append(label);
            where.onchange = () => compare(where.value);
        } else if (item.kind === 'regex') form.append(el('p','保存位置 · 全局正则'));
        const label = el('label',patch ? '要修复的角色' : '与已有资料对比');
        label.append(select);
        form.append(label,match,actions);
        row.append(form);
        const skip = () => finish(row,'已跳过「'+item.name+'」');
        function retry(error) {
            match.textContent = message(error);
            actions.replaceChildren(btn('重新对比',()=>compare(scope)),btn('跳过',skip));
        }
        async function compare(value) {
            scope = value;
            version++;
            form.disabled = true;
            match.textContent = '正在重新对比…';
            try {
                item = (await requestFile('inspect',file,{scope}))[index];
                populate();
            } catch (e) { retry(e); }
            finally { form.disabled = false; }
        }
        async function save(mode,target) {
            if (form.disabled) return;
            form.disabled = true;
            match.textContent = '正在保存…';
            let out;
            try {
                out = await requestFile('commit',file,{index,mode,target:target?.id,expected:target?.revision,scope});
            } catch (e) {
                retry(e);
                form.disabled = false;
                return;
            }
            // A UI refresh failure must not offer a second write.
            let fresh = false;
            try { fresh = await refreshImport(out); } catch { /* Offer manual refresh. */ }
            const text = (mode === 'update' ? '已更新' : mode === 'copy' ? '已另存' : '已导入')+'「'+out.name+'」';
            finish(row,text,out,fresh);
            if (!area.isConnected) notify?.('酒馆资料已保存。');
            refresh?.();
        }
        async function draw() {
            const serial = ++version, target = item.targets.find(t=>t.id === select.value);
            actions.replaceChildren();
            let exact = target?.match === 'exact';
            if (patch && !target) {
                match.textContent = item.targets.length ? '先选择要修复的角色，再检查版本。' : '还没有角色。请先导入原角色卡，再重新对比。';
                actions.append(btn('重新对比',()=>compare(scope)),btn('跳过',skip));
                return;
            }
            if (patch) {
                match.textContent = '正在检查修复字段…';
                try {
                    const check = await requestFile('preview',file,{index,target:target.id});
                    if (serial !== version) return;
                    exact = check.exact;
                    target.revision = check.revision;
                } catch (e) { if (serial === version) retry(e); return; }
            }
            if (exact) {
                match.textContent = '与「'+target.name+'」内容相同，已导入过。';
                actions.append(btn('跳过重复项',skip,true),btn('仍然保留两份',()=>save('copy',target)));
            } else if (target) {
                const title = '「'+target.name+'」'+(target.version ? '（版本 '+target.version+'）' : '');
                match.textContent = patch ? '修复对象为'+title+'。' : '与'+title+'内容有差异，请选择保存方式。';
                const confirm = () => {
                    match.textContent = patch ? '确认把修复内容写入'+title+'吗？' : '将覆盖'+title+'的原内容，确认更新吗？';
                    actions.replaceChildren(btn(patch ? '确认修复' : '确认更新',()=>save('update',target),true),btn('返回',draw));
                };
                actions.append(btn('保留两份',()=>save('copy',target),true),btn(patch ? '修复原角色' : '更新原资料',confirm),btn('跳过',skip));
            } else {
                match.textContent = '未发现相同或同名资料。';
                actions.append(btn('确认导入',()=>save('new'),true),btn('跳过',skip));
            }
        }
        function populate() {
            const ranked = [...item.targets].sort((a,b)=>Number(b.match==='exact')-Number(a.match==='exact')||Number(!!b.match)-Number(!!a.match));
            select.replaceChildren();
            if (!ranked.some(t=>t.match)) select.add(new Option(patch ? '请选择角色' : '作为新资料',''));
            for (const t of ranked) {
                const suffix = t.match === 'exact' ? ' · 内容相同' : t.match ? (t.name === item.name ? ' · 同名' : ' · 名称相近') : '';
                select.add(new Option(t.name+suffix,t.id));
            }
            label.hidden = !ranked.length && !patch;
            draw();
        }
        select.onchange = draw;
        populate();
    }
    return area;
}
