import {getRequestHeaders,saveSettings} from '/script.js';
import {uuidv4} from '/scripts/utils.js';
import {recognize,requireValue} from './resource-formats.js';
import {basename,templates,fingerprint,fingerprintRepair,digest,repairResult} from './resource-compare.js';
import {samePicture} from './portrait-data.js';

const parsed=new WeakMap();
const groups={
    openai:['openai_settings','openai_setting_names'],textgen:['textgenerationwebui_presets','textgenerationwebui_preset_names'],
    kobold:['koboldai_settings','koboldai_setting_names'],novel:['novelai_settings','novelai_setting_names'],
};
const ctx=()=>SillyTavern.getContext();
const kindOf=item=>item.kind==='patch'?'card':item.kind;
// Match the filename used by the server, including after removing reserved characters.
const safeName=name=>String(name).normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u0080-\u009f]/g,'').trim().slice(0,64).replace(/[. ]+$/,'')||'未命名';
async function post(path,body,asText=false){
    const multipart=body instanceof FormData;
    const response=await fetch('/api/'+path,{method:'POST',headers:getRequestHeaders({omitContentType:multipart}),body:multipart?body:JSON.stringify(body)});
    if(!response.ok)throw Error('酒馆读取或保存失败（'+response.status+'）。请刷新后重新对比。');
    const text=await response.text();
    if(asText||!text)return text;
    const value=JSON.parse(text);
    if(value?.error)throw Error('酒馆未能保存这份资料。');
    return value;
}
const readJSON=value=>typeof value==='string'?JSON.parse(value):value;
async function picture(avatar){
    const res=await fetch('/characters/'+encodeURIComponent(avatar),{cache:'no-store'});
    if(!res.ok)throw Error('无法读取原角色图，请刷新后重试。');
    return new Uint8Array(await res.arrayBuffer());
}
// Bound simultaneous reads for remote and mobile deployments with large libraries.
async function readRows(items,read){
    const output=new Array(items.length);
    let next=0;
    async function worker(){
        while(next<items.length){
            const i=next++;
            output[i]=await read(items[i]);
        }
    }
    await Promise.all(Array.from({length:Math.min(4,items.length)},worker));
    return output;
}
async function catalog(kind,scope,cache=new Map()){
    const row=(id,name,value,extra={})=>({id,name,value,finger:fingerprint(kind,value),revision:extra.revision??digest(value),...extra});
    if(kind==='regex'){
        const rules=scope?(await post('characters/get',{avatar_url:scope})).data?.extensions?.regex_scripts:ctx().extensionSettings.regex;
        return (rules||[]).map((v,i)=>row(String(i),v.scriptName,v));
    }
    if(kind==='card'){
        const cards=await post('characters/all',{shallow:false});
        return readRows(cards.filter(c=>c.avatar),async card=>{
            const c=card.json_data?card:await post('characters/get',{avatar_url:card.avatar});
            const value=JSON.parse(c.json_data);
            return row(c.avatar,c.avatar.replace(/\.png$/i,''),value,{title:c.name,chat:c.chat,created:c.create_date,revision:digest([value,c.date_added])});
        });
    }
    if(!cache.has('settings'))cache.set('settings',post('settings/get',{}));
    const s=await cache.get('settings');
    if(kind==='world'){
        return readRows(s.world_names,async name=>row(name,name,await post('worldinfo/get',{name})));
    }
    if(groups[kind]){
        const [items,names]=groups[kind];
        return s[items].map((v,i)=>row(s[names][i],s[names][i],readJSON(v)));
    }
    const table=s[{theme:'themes',quick:'quickReplyPresets'}[kind]||kind];
    requireValue(Array.isArray(table),'这版酒馆不支持此类资料。');
    return table.map(readJSON).filter(v=>typeof v?.name==='string').map(v=>row(v.name,v.name,v));
}
async function candidates(item,rows){
    const kind=kindOf(item),fp=item.kind==='patch'?null:fingerprint(kind,item.data);
    const names=new Set([basename(item.name),basename(safeName(item.name))]);
    const found=[];
    for(const row of rows){
        let exact=fp===row.finger;
        if(exact&&item.image)exact=await samePicture(item.image,await picture(row.id));
        const similar=[row.name,row.title].some(name=>name&&names.has(basename(name)));
        found.push({id:row.id,name:row.name,revision:row.revision,match:exact?'exact':similar?'name':'',version:row.value.data?.character_version});
    }
    return found;
}
async function inspect(item,rows){
    if(item.kind==='unknown')return {kind:item.kind,name:item.name};
    if(item.kind==='book')return {kind:'book',name:item.name,book:item.data};
    const data=item.data.data||item.data;
    return {kind:item.kind,name:item.name,targets:await candidates(item,rows),companion:item.companion,
        summary:item.kind==='card'?{version:data.character_version,rules:data.extensions?.regex_scripts?.length,entries:data.character_book?.entries?.length,greetings:data.alternate_greetings?.length}:item.kind==='quick'?{replies:data.qrList.length}:item.kind==='world'?{entries:Object.keys(data.entries).length}:item.kind==='openai'?{prompts:data.prompts?.length}:undefined,
        fields:item.kind==='patch'?(Array.isArray(data)?data.map(v=>v.path):Object.keys(data)):undefined};
}
async function saveCard(item,row,name,mode){
    const source=item.kind==='patch'?{...row.value,data:repairResult(row.value,item.data).data}:structuredClone(item.data);
    const data=source.data||source,ext=data.extensions||{};
    if(item.kind==='patch')source._tsLastRepair={patch:digest(item.data),result:fingerprintRepair(data)};
    if(mode!=='update' && item.kind==='card' && (item.image||!row)){
        const form=new FormData(),png=!!item.image;
        form.append('avatar',new Blob([png?item.image:JSON.stringify({...source,spec:source.spec||'chara_card_v2',spec_version:source.spec_version||'2.0'})]),'card.'+(png?'png':'json'));
        form.append('file_type',png?'png':'json');form.append('preserved_name',name+'.png');
        await post('characters/import',form);return;
    }
    const form=new FormData(),depth=ext.depth_prompt||{};
    const fav=mode==='update'&&!!(row.value.fav||row.value.data?.extensions?.fav);
    // Passing world separately makes the editor replace embedded lore with the local book.
    // Preserve the supplied book and binding through extensions when applying a repair.
    const fields={json_data:JSON.stringify(source),ch_name:data.name,description:data.description,personality:data.personality,
        scenario:data.scenario,first_mes:data.first_mes,mes_example:data.mes_example,creator_notes:data.creator_notes,creator:data.creator,
        character_version:data.character_version,system_prompt:data.system_prompt,post_history_instructions:data.post_history_instructions,
        extensions:JSON.stringify({...ext,fav}),world:item.kind==='patch'||data.character_book?undefined:ext.world,talkativeness:ext.talkativeness??0.5,
        depth_prompt_prompt:depth.prompt,depth_prompt_depth:depth.depth,depth_prompt_role:depth.role,
        fav};
    if(mode==='update')Object.assign(fields,{avatar_url:row.id,chat:row.chat,create_date:row.created});else fields.file_name=name;
    for(const [key,val] of Object.entries(fields))if(val!=null)form.append(key,String(val));
    if(typeof data.tags==='string')form.append('tags',data.tags);
    else for(const tag of data.tags||[])form.append('tags[]',tag);
    for(const greeting of [data.alternate_greetings??[]].flat())form.append('alternate_greetings[]',greeting);
    const image=item.image||(mode!=='update'&&row?await picture(row.id):null);
    if(image)form.append('avatar',new Blob([image],{type:'image/png'}),'card.png');
    await post('characters/'+(mode==='update'?'edit':'create'),form,true);
}
async function commit(item,rows,{mode,target,expected,scope}){
    const kind=kindOf(item),row=rows.find(r=>r.id===target);
    requireValue(['new','copy','update'].includes(mode),'请选择保存方式。');
    if(mode==='update'||item.kind==='patch'||target)requireValue(row&&row.revision===expected,'原资料已变化，请重新对比。');
    if(mode==='new')requireValue(item.kind!=='patch'&&!(await candidates(item,rows)).some(r=>r.match),'发现已有资料，请重新对比。');
    const base=safeName(item.kind==='patch'?row.name:item.name);
    const taken=name=>rows.some(r=>r.name.normalize('NFC').toLowerCase()===name.toLowerCase());
    let name=mode==='update'?row.name:base;
    if(mode==='copy'&&(taken(base)||row)){let n=2;do{name=base+'（副本 '+n+++'）';}while(taken(name));}
    requireValue(mode==='update'||!taken(name),'名字已经存在，请重新对比。');
    requireValue(!['__proto__','constructor','prototype'].includes(name),'此名称为保留字段，请改名后再导入。');
    if(kind==='card')await saveCard(item,row,name,mode);
    else if(kind==='regex'){
        const scripts=rows.map(r=>r.value),rule={...item.data,scriptName:name,id:(mode==='update'&&row.value.id)||uuidv4()};
        if(mode==='update')scripts[Number(row.id)]=rule;else scripts.push(rule);
        if(scope)await post('characters/merge-attributes',{avatar:scope,data:{extensions:{regex_scripts:scripts}}},true);
        else {
            const settings=ctx().extensionSettings,old=settings.regex;
            settings.regex=scripts;
            try {
                // saveSettings can resolve even after an HTTP failure. Verify the saved rules.
                await saveSettings();
                const saved=readJSON((await post('settings/get',{})).settings);
                requireValue(digest(saved?.extension_settings?.regex||[])===digest(scripts),'酒馆还没有保存规则。请稍后重新对比。');
            } catch(e) {
                if(settings.regex===scripts)settings.regex=old;
                throw e;
            }
        }
        return {kind,name,scripts,avatar:scope};
    }else{
        const value={...item.data};if(templates.has(kind))value.name=name;
        if(kind==='world')await post('worldinfo/edit',{name,data:value});
        else if(kind==='theme'||kind==='quick')await post(kind==='theme'?'themes/save':'quick-replies/save',value,true);
        else await post('presets/save',{apiId:kind==='textgen'?'textgenerationwebui':kind,name,preset:value});
        return {kind,name,value};
    }
    return {kind,name};
}
let tail=Promise.resolve();
export async function requestFile(action,file,params={}){
    requireValue(file.size<=32*1024*1024,'文件超过 32 MB。');
    if(!parsed.has(file))parsed.set(file,file.arrayBuffer().then(b=>recognize(new Uint8Array(b),file.name)));
    const items=await parsed.get(file);
    if(action==='inspect'){
        // Batches share only the read-only review snapshot. Every write checks a fresh catalog.
        const lists=params.lists??new Map();
        return Promise.all(items.map(item=>{
            if(['book','unknown'].includes(item.kind))return inspect(item,[]);
            const kind=kindOf(item),key=kind==='regex'?kind+':'+(params.scope??''):kind;
            if(!lists.has(key))lists.set(key,catalog(kind,params.scope,lists));
            return lists.get(key).then(rows=>inspect(item,rows));
        }));
    }
    const execute=async()=>{
        const item=items[params.index],rows=await catalog(kindOf(item),params.scope);
        if(action==='preview'){
            const row=rows.find(r=>r.id===params.target);requireValue(row,'请先选择角色。');
            return {exact:repairResult(row.value,item.data).exact,revision:row.revision};
        }
        requireValue(action==='commit','无法识别的导入操作。');
        return commit(item,rows,params);
    };
    const work=tail.then(()=>navigator.locks?navigator.locks.request('tavern-workspace-import',execute):execute());
    tail=work.catch(()=>{});return work;
}
