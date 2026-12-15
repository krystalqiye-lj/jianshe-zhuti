import {sha256} from './import-sha256.js';
import {ordered,applyRepair,quickReplySet} from './resource-formats.js';
export const digest = value => sha256(JSON.stringify(ordered(value)));
const basename = name => String(name).normalize('NFKC').toLowerCase().replace(/(?:[\s_.（(【\[-]*(?:v(?:er(?:sion)?)?\.?\s*\d+(?:\.\d+)*|\d+(?:\.\d+)+|最新版|更新版|修复版|新版|副本\s*\d*)[）)】\]]*)+$/giu,'').trim();
const templates = new Set(['context','instruct','reasoning','sysprompt','quick','theme']);
function normalizedCard(data) {
    const defaults = {description:'',personality:'',scenario:'',first_mes:'',mes_example:'',tags:[],extensions:{},creator_notes:'',system_prompt:'',post_history_instructions:'',creator:'',character_version:'',alternate_greetings:[]};
    const out = {...defaults,...data,extensions:{...data.extensions}};
    // SillyTavern's editor mirrors creator_notes as creatorcomment on V1 cards.
    if (data.creator_notes == null && typeof data.creatorcomment==='string') out.creator_notes=data.creatorcomment;
    if (out.creatorcomment===out.creator_notes) delete out.creatorcomment;
    if (Array.isArray(out.group_only_greetings) && !out.group_only_greetings.length) delete out.group_only_greetings;
    for(const key of ['chat','fav','avatar','create_date','json_data','talkativeness']) delete out[key];
    delete out.extensions.fav;
    if (Number(out.extensions.talkativeness)===0.5) delete out.extensions.talkativeness;
    if (out.extensions.world==='') delete out.extensions.world;
    const depth=out.extensions.depth_prompt;
    if(depth && !depth.prompt && Number(depth.depth)===4 && depth.role==='system' && Object.keys(depth).every(k=>['prompt','depth','role'].includes(k)))delete out.extensions.depth_prompt;
    return out;
}
function fingerprint(kind, value) {
    if (kind==='card') {
        const data=normalizedCard(value.data ?? value);
        const ignored=new Set(['data','spec','spec_version','chat','create_date','fav','avatar','json_data','talkativeness','_tsLastRepair']);
        const extras=Object.fromEntries(Object.entries(value.data ? value : {}).filter(([key,v])=>{
            if (ignored.has(key) || (key==='creatorcomment' && v===data.creator_notes)) return false;
            return !Object.hasOwn(data,key) || digest(v)!==digest(data[key]);
        }));
        return digest({data,extras});
    }
    const data=kind==='quick' ? quickReplySet(value) ?? {...value} : {...value};
    if (kind==='regex') {delete data.id;delete data.scriptName;}
    if (templates.has(kind)) delete data.name;
    return digest(data);
}
function repairResult(card,patch) {
    const original=card.data ?? card, before=digest(normalizedCard(original));
    const previous=card._tsLastRepair;
    if(previous?.patch===digest(patch) && previous.result===before) return {data:original,exact:true};
    const data=applyRepair(original,patch);
    return {data,exact:digest(normalizedCard(data))===before};
}
export const fingerprintRepair=data=>digest(normalizedCard(data));
export {basename,templates,fingerprint,repairResult};
