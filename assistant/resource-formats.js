import {cardText,pngSignature} from './portrait-data.js';
export const folders = {
    card: 'characters', world: 'worlds', openai: 'openAI_Settings', textgen: 'textGen_Settings',
    kobold: 'koboldAI_Settings', novel: 'novelAI_Settings', context: 'context', instruct: 'instruct',
    sysprompt: 'sysprompt', reasoning: 'reasoning', theme: 'themes', quick: 'quickreplies',
};
const fields = new Set('name description personality scenario first_mes mes_example creator_notes system_prompt post_history_instructions alternate_greetings tags creator character_version extensions character_book group_only_greetings nickname assets creation_date modification_date source creator_notes_multilingual'.split(' '));
const banned = new Set(['__proto__', 'prototype', 'constructor']);
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (v, keys) => keys.some(k => Object.hasOwn(v,k));
export function requireValue(condition, message) { if (!condition) throw new Error(message); }
function checkObject(v, depth = 0) {
    requireValue(depth < 120, '文件嵌套太深。');
    if (!v || typeof v !== 'object') return;
    for (const [k,child] of Object.entries(v)) {
        requireValue(!banned.has(k), '文件含有不支持的字段名。');
        checkObject(child,depth + 1);
    }
}
export function ordered(value) {
    if (Array.isArray(value)) return value.map(ordered);
    if (obj(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k,ordered(value[k])]));
    return value;
}
const patchOps = new Set(['add','remove','replace','copy','move','test']);
const operations = v => Array.isArray(v) && v.length > 0 && v.every(x => obj(x) && patchOps.has(x.op) && typeof x.path === 'string');
const regex = v => obj(v) && typeof v.scriptName === 'string' && typeof v.findRegex === 'string' && typeof v.replaceString === 'string' && Array.isArray(v.placement);
// The stock Default set is still in the legacy format. Use the same migration
// as the 1.19 Quick Reply extension for both incoming and installed sets.
export function quickReplySet(value) {
    if (Array.isArray(value.qrList)) {
        // QuickReply.from reads contextList.map during startup.
        const valid = value.qrList.every(q=>obj(q) && (q.contextList == null ||
            (Array.isArray(q.contextList) && q.contextList.every(obj))));
        return valid ? {...value, version:2} : null;
    }
    if (!Array.isArray(value.quickReplySlots) || !value.quickReplySlots.every(obj)) return null;
    const qrList = value.quickReplySlots.map((slot, index) => ({
        id:index+1, label:slot.label ?? '', title:slot.title ?? '', message:slot.mes ?? '',
        isHidden:slot.hidden ?? false, automationId:slot.automationId ?? '',
        executeOnStartup:slot.autoExecute_appStartup ?? false,
        executeOnUser:slot.autoExecute_userMessage ?? false,
        executeOnAi:slot.autoExecute_botMessage ?? false,
        executeOnChatChange:slot.autoExecute_chatLoad ?? false,
        executeOnGroupMemberDraft:slot.autoExecute_groupMemberDraft ?? false,
        executeOnNewChat:slot.autoExecute_newChat ?? false,
        executeBeforeGeneration:slot.autoExecute_beforeGeneration ?? false,
        contextList:Array.isArray(slot.contextMenu) ? slot.contextMenu.filter(obj).map(link=>({
            set:link.preset, isChained:link.chain,
        })) : [],
    }));
    return {
        name:value.name, version:2, qrList, idIndex:qrList.length,
        disableSend:value.quickActionEnabled ?? false,
        placeBeforeInput:value.placeBeforeInputEnabled ?? false,
        injectInput:value.AutoInputInject ?? false,
    };
}
function patchBody(v) {
    const data = v?.data ?? v;
    return obj(data) && Object.keys(data).length && Object.keys(data).every(k => fields.has(k)) && has(data,[...fields].filter(k => !['name','tags','creator','extensions'].includes(k))) ? data : null;
}
function detect(v, name, image) {
    const item = (kind, data = v, title = v?.name || name) => ({ kind, data, name: String(title), image });
    if (operations(v)) return item('patch',v,name);
    if (Array.isArray(v)) return v.flatMap((s,i) => detect(s,name+' '+(i+1)));
    if (!obj(v)) return item('unknown',null,name);
    if (regex(v)) return item('regex',v,v.scriptName);
    if (typeof v.data?.name === 'string' && (['chara_card_v2','chara_card_v3'].includes(v.spec) || has(v.data,['first_mes','mes_example']))) return item('card',v,v.data.name);
    if (typeof v.name === 'string' && typeof v.description === 'string' && has(v,['first_mes','mes_example','personality','scenario'])) return item('card', {data:v},v.name);
    if (typeof v.char_name === 'string' && typeof v.char_persona === 'string') return item('card',{data:{...v,name:v.char_name,description:v.char_persona,first_mes:v.char_greeting||'',mes_example:v.example_dialogue||'',scenario:v.world_scenario||''}},v.char_name);
    const changes = v.patch ?? v.changes ?? v.updates;
    if (changes !== undefined) {
        const partial = changes?.data ?? changes;
        if (operations(changes) || (obj(partial) && Object.keys(partial).length && Object.keys(partial).every(k => fields.has(k)))) return item('patch', operations(changes) ? changes : partial,v.target?.name || (typeof v.target === 'string' && v.target) || v.character_name || v.name || name);
        return item('unknown',null,name);
    }
    if (obj(v.entries) && Object.values(v.entries).every(x => obj(x) && typeof x.content === 'string')) return item('world');
    if (Array.isArray(v.entries) && v.entries.every(x => obj(x) && typeof x.content === 'string' && Array.isArray(x.keys))) return item('book');
    if (has(v,['prompts','prompt_order','openai_max_tokens','openai_max_context','chat_completion_source'])) return item('openai');
    if (has(v,['story_string'])) return item('context');
    if (has(v,['input_sequence','output_sequence'])) return item('instruct');
    if (typeof v.prefix==='string' && typeof v.suffix==='string' && 'separator' in v) return item('reasoning');
    if (typeof v.content==='string' && typeof v.name==='string' && Object.keys(v).every(k=>['name','content','post_history','extensions'].includes(k))) return item('sysprompt');
    if (has(v,['repetition_penalty_range','tail_free_sampling']) && has(v,['order','phrase_rep_pen','prefix'])) return item('novel');
    // Both Kobold and text generation exports contain sampler_order and rep_pen.
    if (has(v,['temp','temperature']) && has(v,['temperature_last','sampler_priority','rep_pen_decay','dynatemp','dry_multiplier'])) return item('textgen');
    if (Array.isArray(v.sampler_order) && 'rep_pen' in v) return item('kobold');
    if (has(v,['temp','temperature']) && has(v,['rep_pen','top_k','min_p','temperature_last'])) return item('textgen');
    if ('main_text_color' in v && has(v,['blur_strength','blur_tint_color'])) return item('theme');
    const replies = typeof v.name==='string' && quickReplySet(v);
    if (replies) return item('quick',replies);
    const packageKeys = ['resources','files','items','regex_scripts','scripts','worldbook','world_book','character_book','world','worlds','preset','card','character','regex','presets','worldbooks','characters','patches','context','instruct','sysprompt','reasoning','textcompletion','text_completion','system_prompt','quick','quick_replies','quickReplyPresets'];
    const parts = Object.entries(v).filter(([k,child])=>packageKeys.includes(k) && child && typeof child==='object');
    if (parts.length) {
        const sections=parts.flatMap(([k,child]) => detect(child,k==='character_book' ? v.name || name : name));
        for(const [k,child] of Object.entries(v)) {
            if(child && typeof child==='object' && !packageKeys.includes(k) && !['extensions','_wm','tags','metadata'].includes(k)) sections.push(item('unknown',null,k));
        }
        return sections;
    }
    const partial = patchBody(v);
    return partial ? item('patch',partial,name) : item('unknown',null,name);
}
export function recognize(bytes, filename) {
    const name = filename.replace(/\.[^.]*$/,'') || '未命名';
    const isPng = pngSignature.every((byte,index) => byte === bytes[index]);
    let data, image;
    try {
        if (isPng) { image=bytes; data=cardText(bytes); }
        else data=JSON.parse(new TextDecoder().decode(bytes));
    } catch { throw Error(isPng?'这张 PNG 没有可读取的角色卡资料。':'无法读取为酒馆 JSON 或带角色资料的 PNG。'); }
    checkObject(data);
    const items = [detect(data,name,image)].flat(Infinity).flatMap(item => {
        if (!['quick','card'].includes(item.kind)) return [item];
        const rules = item.data.data?.extensions?.regex_scripts;
        const embedded = (Array.isArray(rules) ? rules : []).map(rule => JSON.stringify(ordered(rule)));
        const companions = (Array.isArray(item.data.extensions?.regex_scripts) ? item.data.extensions.regex_scripts : [])
            .filter(rule => regex(rule) && !embedded.includes(JSON.stringify(ordered(rule))))
            .map(rule => ({kind:'regex',name:rule.scriptName,data:rule,companion:item.name}));
        return [item, ...companions];
    });
    requireValue(items.length && items.length<=250,'每批支持 1 至 250 项资料。');
    return items;
}
function pointer(root, path, add = false) {
    requireValue(typeof path==='string' && path.startsWith('/') && !/~(?![01])/.test(path),'修复包的字段路径无效。');
    const keys = path.slice(1).split('/').map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~'));
    if(keys[0]==='data') keys.shift();
    requireValue(fields.has(keys[0]) && keys.every(k=>!banned.has(k)), '修复包指定了不支持的角色字段。');
    let parent = root;
    for (const key of keys.slice(0,-1)) {
        requireValue(parent && typeof parent==='object' && Object.hasOwn(parent,key) && (!Array.isArray(parent)||/^(0|[1-9]\d*)$/.test(key)),'修复包与此版本的角色字段不匹配。');
        parent = parent[key];
    }
    let key = keys.at(-1);
    requireValue(parent && typeof parent==='object','要修复的字段不存在。');
    if (Array.isArray(parent)) {
        if (key==='-' && add) key=parent.length;
        requireValue(/^(0|[1-9]\d*)$/.test(key) && Number(key)<parent.length+(add?1:0),'修复包的列表位置无效。');
        key=Number(key);
    }
    requireValue(add || Object.hasOwn(parent,key),'修复包需要的原字段不存在。');
    return {parent,key};
}
function merge(into, patch) {
    for (const [k,v] of Object.entries(patch)) {
        if (obj(v) && obj(into[k])) merge(into[k],v); else into[k]=structuredClone(v);
    }
}
export function applyRepair(original, patch) {
    const next = structuredClone(original);
    if (!Array.isArray(patch)) merge(next,patch);
    else for (const op of patch) {
        const {op:mode,path} = op;
        let value = op.value;
        if (['copy','move'].includes(mode)) {
            requireValue(mode!=='move' || !path.startsWith(op.from+'/'),'不能把字段移入自身。');
            const from=pointer(next,op.from);
            value=structuredClone(from.parent[from.key]);
            if (mode==='move') { if(Array.isArray(from.parent)) from.parent.splice(from.key,1); else delete from.parent[from.key]; }
        } else if(mode!=='remove') requireValue(Object.hasOwn(op,'value'),'修复操作缺少值。');
        const add=['add','copy','move'].includes(mode), {parent,key}=pointer(next,path,add);
        if (mode==='test') requireValue(JSON.stringify(ordered(parent[key]))===JSON.stringify(ordered(value)),'版本校验失败，这个修复包不适用于选中的角色。');
        else if (mode==='remove') { if(Array.isArray(parent)) parent.splice(key,1); else delete parent[key]; }
        else if (add && Array.isArray(parent)) parent.splice(key,0,structuredClone(value));
        else parent[key]=structuredClone(value);
    }
    requireValue(typeof next.name==='string' && next.name.trim(),'修复后的角色缺少名称。');
    return next;
}
