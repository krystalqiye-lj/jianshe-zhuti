// Home integration for 建设主题. All page changes use the existing theme router.
import { interpret, paths, rankFeatures, normalize } from './help-engine.js';
import { diagnoseError, watchErrors, searchHelp, askHelp } from './help.js';
import { wantsDiagnosis } from './diagnostics.js';

const shortcuts = [
    ['manual','中文手册','按问题查阅酒馆官方手册的中文导读。','帮助 教程 指南 怎么用 官方文档'],
    ['global','全局世界书设置','选所有角色共用的书，或修改关键词触发设置。','全局世界书 全局设置 共用 触发'],
    ['archives','存档管理','先选角色，再切换、重命名或导入存档。','历史聊天 旧档 删档 重命名 聊天记录'],
    ['story','编辑开场白','选择角色，打开人设与故事。','开场白 修改开场 开场故事'],
    ['pair','切换对话的预设和模型','给这次对话选用另一套回复预设或模型连接。','切换模型 切换预设 模型选择 预设选择 搭配'],
    ['generation','生成参数','调整回复长度、随机程度和流式输出。','温度 上下文长度 流式输出 参数'],
    ['usage','使用统计','查看聊天轮数和使用情况。','统计 轮数'],
    ['summary','自动总结聊天','查看摘要扩展的设置。','摘要 自动总结 总结聊天'],
    ['backup','下载备份','查看可以备份到本机的资料。','数据管理 导出备份 备份数据'],
    ['settings','个人设置','查看所有偏好与工具。','设置'],
].map(([action,title,help,keywords])=>({action,title,help,keywords:title+' '+keywords}));
const targets={banner:'banner',appearance:'users',importChat:'archives'};
const labels={api:'模型连接',settings:'个人设置',guide:'新手指引',imports:'导入文件',roles:'选择角色',manage:'我的角色',preset:'预设库',
    generation:'生成参数',chat:'继续聊天',world:'世界书',cover:'更换角色封面',story:'编辑开场白',memory:'故事记忆',chatBackdrop:'聊天背景',
    archives:'存档管理',pair:'选择预设和模型',extensions:'扩展管理',regex:'正则规则',format:'消息格式',length:'回复长度',diagnosis:'报错排查'};
const roleActions=new Set(['roles','cover','story','chat','memory','chatBackdrop','archives','pair']);
const connected=ctx=>!!ctx?.onlineStatus && ctx.onlineStatus!=='no_connection';

export function findActions(query,settings=[]){
    const q=normalize(query);
    if(!q)return [];
    const result=[], seen=new Set();
    function add(item){
        const action=targets[item.id]||item.action;
        const key=item.field?item.key+':'+item.title:action;
        if(!seen.has(key)){seen.add(key);result.push({...item,action});}
    }
    const exact=shortcuts.find(item=>normalize(item.title)===q);
    if(exact)add(exact);
    const alias=/导入|上传|修复包/.test(q)?null:
      /全局世界书|共用的书/.test(q)?'global':/存档|删档|旧档|历史聊天/.test(q)?'archives':
      /开场白|开场故事/.test(q)?'story':/切换(?:预设|模型)|(?:预设|模型)选择/.test(q)?'pair':
      /手册|教程|帮助|官方文档/.test(q)?'manual':/自动总结/.test(q)?'summary':null;
    if(alias)add(shortcuts.find(item=>item.action===alias));
    if(/^(我|请问|新手)?(怎么|如何|怎样)(才能|能|开始)?(聊|玩|聊天|对话|开聊|使用)(啊|呢|呀)?$/.test(q))
        add(paths.find(item=>item.id==='guide'));
    if(/^(?:报错排查|排查报错|最近报错|错误记录|错误排查|报错|排错)$/.test(q))add(paths.find(item=>item.id==='diagnosis'));
    const matched=interpret(query).paths;
    matched.forEach(add);
    const all=[...shortcuts,...paths,...settings].filter(item=>
        (item.action!=='imports' || /导入|上传|文件|修复包|重复|png|json/.test(q)) &&
        (item.id!=='importChat' || /导入|上传|jsonl/.test(q)));
    const more=q.length===1?all.filter(item=>item.title.includes(q)):rankFeatures(query,all,10);
    if(matched.length && !alias && matched[0].action==='imports')return result;
    for(const item of more){
        if(result.length>=4)break;
        if(matched.length && !normalize(item.keywords).includes(q))continue;
        if(matched.length && item.field && matched.some(hit=>['font','length','style'].includes(hit.action)))continue;
        add(item);
    }
    return result;
}

export function installFinder(host){
    const {root,ctx,modal,icon,escapeHtml:esc,toast}=host;
    let lastKey='',history=[],delay,pending=false,alive=true;
    const stop=watchErrors((summary,detail)=>{
        if(history[0]?.summary===summary && history[0]?.detail===detail)return;
        history.unshift({summary,detail});history.length=Math.min(6,history.length);
    });
    const button=(action,text,cls='lj-soft')=>`<button type="button" class="${cls}" data-lj-go="${esc(action)}">${esc(text)}</button>`;
    function panel(name,body='',width='600px'){
        const layer=modal(name,`<div class="lj-assist">${body}</div>`,width);
        const main=layer.querySelector('.lj-assist');
        main.addEventListener('click',event=>{
            const item=event.target.closest('[data-lj-go]');
            if(item)void go(item.dataset.ljGo);
        });
        return {main,layer};
    }
    function choose(action='chat',onPick){
        const cards=host.characters();
        const {main,layer}=panel(action==='roles'?'选择角色':(labels[action]||'选择角色')+' · 选择角色',
          `<p>${esc(({memory:'先打开这个角色最近的对话，再查看这份存档的记忆。',chatBackdrop:'先进入角色对话，再选择聊天背景。',pair:'先进入角色对话，再调整当前存档的搭配。',cover:'选择一张卡，再点封面更换图片。',archives:'打开角色最近的对话，再管理这张卡的存档。'})[action]|| (onPick?'选择后回到指引，准备好再进入聊天。':'选择要打开的角色。'))}</p>
          <input type="search" placeholder="输入角色名" aria-label="查找要打开的角色" autocomplete="off">
          <div class="lj-assist-picks"></div>${button('imports','导入角色卡')}`,'490px');
        const field=main.querySelector('input'),list=main.querySelector('.lj-assist-picks');
        function draw(){
            const f=field.value.trim().toLowerCase();
            list.innerHTML=cards.map(({key,name,thumb},i)=>!f || name.toLowerCase().includes(f)?
              `<button class="lj-assist-pick" data-index="${i}"><img loading="lazy" alt="" src="${esc(thumb)}"><span>${esc(name)}</span>${icon('back')}</button>`:'').join('')||'<p>没有找到角色。可以先导入一张角色卡。</p>';
        }
        draw();field.oninput=draw;
        list.onclick=e=>{
            const entry=e.target.closest('[data-index]');if(!entry)return;
            const card=cards[Number(entry.dataset.index)];
            if(onPick){host.closeDialog(layer);onPick(card.key);return;}
            void go(action==='roles'?'chat':action,card);
        };
    }
    function guide(){
        const {main,layer}=panel('新手指引');
        let picked=lastKey||host.selectedKey();
        function draw(){
            if(!layer.isConnected)return;
            const cards=host.characters(),card=cards.find(s=>s.key===picked),online=connected(ctx());
            const ready=Number(!!card)+Number(online),preset=host.preset();
            function step(n,label,status,text,id,ok){
                return `<button class="lj-guide-step" type="button" ${id?'data-lj-go="'+id+'"':'data-pick-role'}>
                  <i>${ok?'✓':n}</i><span><strong>${label}</strong><small>${esc(text)}</small></span><b>${status} ›</b></button>`;
            }
            main.innerHTML=`<div class="lj-guide-status"><strong>开始第一次聊天</strong><span>准备好 ${ready} / 2 项</span></div>
              <progress aria-label="聊天准备进度" value="${ready}" max="2"></progress>
              ${step(1,'选择角色',card?'更换':cards.length?'去选择':'去导入',card?card.name:cards.length?'已有 '+cards.length+' 张角色卡，选一个想聊天的人。':'选择朋友分享的角色卡原图或文件。',cards.length?'':'imports',!!card)}
              ${step(2,'连接模型',online?'已连接':'去连接',online?'酒馆当前显示已连接，可以开始聊天。':'选择服务商，填好地址和密钥，选模型后连接。','api',online)}
              ${step('·','查看回复预设','可选',preset?'当前预设为「'+preset+'」，也可以在聊天时切换。':'先用默认设置就可以，预设决定角色怎么写回复。','preset',false)}
              <button class="lj-primary lj-guide-start" type="button" ${ready===2?'':'disabled'}>${ready===2?'和 '+esc(card.name)+' 聊天':!card?'请先选择角色':'还需要连接模型'}</button>
              <div class="lj-assist-links">${cards.length?button('imports','导入文件'):''}${button('manual','中文手册')}${button('diagnosis','报错排查')}</div>`;
            const pick=main.querySelector('[data-pick-role]');
            if(pick)pick.onclick=()=>choose('roles',key=>{lastKey=picked=key;draw();});
            main.querySelector('.lj-guide-start').onclick=()=>{if(card && online)void go('chat',card);};
        }
        layer.addEventListener('lj-resume',draw);
        layer.addEventListener('lj-status',draw);
        draw();
    }
    const events=ctx()?.eventSource;
    const update=()=>document.querySelector('#lj-portal [aria-label="新手指引"]')?.closest('.lj-modal-backdrop')?.dispatchEvent(new Event('lj-status'));
    const types=['ONLINE_STATUS_CHANGED','OAI_PRESET_CHANGED_AFTER','CHARACTER_EDITED','CHARACTER_DELETED'].map(k=>ctx()?.eventTypes?.[k]).filter(Boolean);
    types.forEach(type=>events?.on(type,update));
    async function imports(){
        const {main,layer}=panel('导入文件','正在准备导入…','730px');
        try{
            const {mountImporter}=await import('./importer.js');
            if(!layer.isConnected)return;
            main.replaceChildren();
            mountImporter(main,{go,refresh:host.refresh,notify:toast});
        }catch(err){
            console.warn('[建设主题] 导入模块加载失败',err);
            main.textContent='导入工具加载失败。请更新建设主题并刷新页面。也可以在「我的角色」或「世界书」使用原有导入功能。';
        }
    }

    async function copyText(text){
        try{
            if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
            else{
                const field=document.createElement('textarea');
                field.value=text;field.style.cssText='position:fixed;left:0;bottom:0;opacity:0;';
                document.body.append(field);
                try{field.select();if(!document.execCommand('copy'))throw Error();}finally{field.remove();}
            }
            toast('已复制报错信息。');
        }catch{toast('浏览器不允许直接复制，请长按文字选择复制。');}
    }
    function diagnosis(query=''){
        const {main}=panel('报错排查',`<p>只在本页查原因。可输入错误码或简短提示，请先去掉密钥和隐私信息。</p>
            <input type="search" autocomplete="off" aria-label="输入错误提示" placeholder="例如 401、429、连接超时">
            <div class="lj-diagnosis" aria-live="polite"></div>
            <div class="lj-assist-title">本页最近报错</div>
            <div class="lj-assist-errors"></div>`);
        const field=main.querySelector('input'),log=main.querySelector('.lj-assist-errors'),answer=main.querySelector('.lj-diagnosis');
        function explain(){
            const value=field.value.trim();
            if(!value){answer.replaceChildren();return;}
            const info=diagnoseError(value);
            answer.innerHTML=`<strong>${esc(info.title)}</strong><p>${esc(info.explanation)}</p>
                ${info.action!=='diagnosis'?button(info.action,'打开'+(labels[info.action]||'相关设置')):''}`;
        }
        field.value=query;field.oninput=explain;explain();
        log.innerHTML=history.map(({summary,detail},index)=>`<div class="lj-error-item"><button type="button" data-error="${index}">${esc(summary)}</button>
            ${detail && detail!==summary?'<p>'+esc(detail)+'</p>':''}<button type="button" data-copy="${index}">复制报错</button></div>`).join('')||
            '<p>本次打开页面后，还没有记录到错误。</p>';
        const snapshot=history.slice();
        log.onclick=e=>{
            const {error,copy}=e.target.dataset;
            if(error!==undefined){field.value=snapshot[error].summary;explain();}
            if(copy!==undefined){const {summary,detail}=snapshot[copy];void copyText([...new Set([summary,detail].filter(Boolean))].join('\n'));}
        };
    }
    function notes(rows){
        return rows.map(row=>`<details class="lj-help-note"><summary>${esc(row.title)}</summary>
            <p>${esc(row.text)}</p>${row.action?button(row.action,'打开'+(labels[row.action]||'对应功能')):''}
            ${row.url?`<a target="_blank" rel="noopener noreferrer" href="${esc(row.url)}">查看官方原文</a>`:''}</details>`).join('');
    }
    function manual(query=''){
        const {main}=panel('中文手册',`<p>按操作名称或问题搜索。点标题展开步骤，点「查看官方原文」才会打开外部网页。</p>
            <input type="search" placeholder="例如 世界书怎么用" aria-label="搜索中文手册">
            <div class="lj-help-results"></div>`);
        const input=main.querySelector('input'),results=main.querySelector('.lj-help-results');
        input.value=query;
        let ticket=0;
        async function show(){
            const n=++ticket;
            const rows=await searchHelp(input.value, input.value.trim()?12:100);
            if(n!==ticket)return;
            const docs=rows.filter(row=>row.url),local=rows.filter(row=>row.action);
            results.innerHTML=(input.value.trim()?notes(local.slice(0,2)):'')+
                (docs.length?'<div class="lj-assist-title">官方手册中文导读</div>'+notes(docs):'<p>未找到相关手册内容。试试「角色卡」「模型」或「预设」。</p>');
        }
        input.oninput=show;void show();
    }
    function ask(query){
        const {main}=panel('请模型解答',`<p>确认后会将下方问题和相关的公开帮助资料发给当前模型，可能消耗额度。不会附上你的聊天、角色资料或报错记录。</p>
          <textarea maxlength="650" aria-label="向模型提问" placeholder="不要填写密钥和私人信息"></textarea>
          <div class="lj-assist-links"><button type="button" class="lj-primary" data-send-help>确认提问</button>${button('api','模型连接')}</div>
          <div role="status" class="lj-help-answer"></div>`);
        const input=main.querySelector('textarea'),send=main.querySelector('[data-send-help]'),result=main.querySelector('.lj-help-answer');
        input.value=query.slice(0,650);
        send.onclick=async()=>{
            if(pending){toast('正在等待上次解答，请稍后再试。');return;}
            const question=input.value.trim();
            if(!question){input.focus();return;}
            pending=send.disabled=input.readOnly=true;result.textContent='正在查找相关说明…';
            try{
                const rows=await searchHelp(question,5);
                if(!main.isConnected)return;
                result.textContent='正在等待模型解答…';
                const text=await askHelp(question,ctx(),rows);
                result.textContent=text;
                const routes=[...new Set(rows.filter(r=>r.action&&r.action!=='api').map(r=>r.action))].slice(0,2);
                for(const action of routes)result.insertAdjacentHTML('beforeend',button(action,'打开'+(labels[action]||paths.find(p=>p.action===action)?.title||'相关功能')));
            }catch{result.textContent='暂时无法解答，请检查模型连接。';}
            finally{pending=send.disabled=input.readOnly=false;}
        };
    }

    function attach(){
        clearTimeout(delay);
        const area=root.querySelector('.lj-finder');
        if(!area)return;
        const input=root.querySelector('#lj-search'), banner=root.querySelector('.lj-single-banner');
        let items=[],ticket=0,composing=false,fields;
        input.autocomplete='off';
        const fieldQuery=()=>input.value.trim().slice(0,500);
        function draw(expand=false){
            clearTimeout(delay);
            const n=++ticket,query=fieldQuery();
            area.hidden=!query&&!expand;
            if(banner)banner.hidden=!area.hidden;
            if(area.hidden){area.replaceChildren();delete area.dataset.hits;return;}
            const title=root.querySelector('#lj-character-grid .lj-character-card');
            if(!fields && query.length>=2)fields=host.settings();
            items=query?findActions(query,fields):['model','world','preset','cover'].map(id=>paths.find(p=>p.id===id));
            const issue=wantsDiagnosis(query)?diagnoseError(query):null;
            if(issue && !items.some(i=>i.action==='diagnosis'))items.unshift({action:'diagnosis',title:issue.title,help:issue.explanation});
            const links=items.slice(0,expand?5:3);
            area.dataset.hits=String(links.length>0);
            area.innerHTML=`<div class="lj-find-heading"><strong>${query?'相关功能':'常用功能'}</strong>
                <button type="button" data-clear>${icon('close')}收起</button></div>
                <div class="lj-find-options">${links.map((v,i)=>`<button type="button" class="lj-find-hit" data-idx="${i}" data-lj-go="${esc(v.action)}"><span><strong>${esc(v.title)}</strong><small>${esc(v.help)}</small></span>${icon('back')}</button>`).join('')}</div>
                <div class="lj-find-docs"></div>
                <div class="lj-assist-links">${links.some(v=>v.action==='manual')?'':button('manual','中文手册')}${links.some(v=>v.action==='diagnosis')?'':button('diagnosis','报错排查')}${button('ask','请模型解答')}</div>`;
            if(!links.length)area.querySelector('.lj-find-heading strong').textContent=title?'已找到角色，见下方':'查找使用方法';
            if(!query || (title && !links.length && !expand))return;
            delay=setTimeout(async()=>{
                const rows=await searchHelp(query,7);
                if(!alive||!area.isConnected||!rows||n!==ticket||fieldQuery()!==query)return;
                const docs=rows.filter(row=>row.url).slice(0,expand?4:1);
                if(docs.length)area.querySelector('.lj-find-docs').innerHTML=`<div class="lj-assist-title">官方手册中文导读</div>${notes(docs)}`;
            },expand?0:170);
        }
        input.oncompositionstart=()=>{composing=true;};
        input.oncompositionend=()=>{composing=false;draw();};
        input.addEventListener('lj-cards-filtered',()=>{if(!composing)draw();});
        input.onkeydown=e=>{
            if(composing||e.isComposing||e.keyCode===229)return;
            if(e.key==='Enter'){e.preventDefault();e.stopPropagation();draw(true);input.blur();}
            if(e.key==='ArrowDown'&&!area.hidden){e.preventDefault();area.querySelector('.lj-find-hit')?.focus();}
        };
        area.onclick=e=>{
            const el=e.target.closest('button');if(!el)return;
            if(el.hasAttribute('data-clear')){
                input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));return;
            }
            const action=el.dataset.ljGo;
            if(action)void go(action,items[el.dataset.idx]||{});
        };
        area.addEventListener('lj-expand',()=>draw(true));
        draw();
    }

    async function go(action,data={}){
        if(!alive)return;
        const query=root.querySelector('.lj-finder')?root.querySelector('#lj-search').value.trim():'';
        try{
            if(action==='search')return root.querySelector('.lj-finder')?.dispatchEvent(new Event('lj-expand'));
            if(action==='guide')return guide();
            if(action==='imports')return await imports();
            if(action==='diagnosis')return diagnosis(wantsDiagnosis(query)?query:'');
            if(action==='manual')return manual(normalize(query)==='中文手册'?'':query);
            if(action==='ask')return ask(query);
            if(roleActions.has(action)&&!data.key)return choose(action);
            return await host.open(action,data);
        }catch(error){toast('打开功能时遇到问题，请稍后重试。');console.warn('[建设主题] 搜索操作失败',action,error);}
    }
    return {attach,go,dispose(){alive=false;stop?.();clearTimeout(delay);history=[];types.forEach(type=>events?.removeListener(type,update));}};
}
