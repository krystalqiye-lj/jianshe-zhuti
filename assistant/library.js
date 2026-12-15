// Adapted from tavern-search-workspace/library.js (AGPL-3.0).
import {words as tokenize} from './help-engine.js';
import {chineseAnswer} from './answer-language.js';
export const sourceLabels={official:'官方手册中文导读'};
function officialPage(page){
    try{
        const url=new URL(page.url);
        return page.kind==='official'&&url.origin==='https://github.com'&&!url.username&&!url.password&&!url.search&&!url.hash&&/^\/SillyTavern\/SillyTavern-Docs\/blob\/[a-f0-9]{40}\//.test(url.pathname);
    }catch{return false;}
}
let pending;
export function loadLibrary(){
    if(!pending)pending=fetch(new URL('./help-library.json',import.meta.url)).then(response=>{
        if(!response.ok)throw Error('library unavailable');return response.json();
    }).then(data=>({...data,pages:data.pages.filter(officialPage)})).catch(error=>{pending=null;throw error;});
    return pending;
}
const bridges=[
    [/连不上|连(?:接|结|接不上)|链接不上|接口|密钥|鉴权|401|403|429|api/i,'api connection api连接'],
    [/角色卡|人物卡|导入失败|png/i,'character card 导入 角色卡'],
    [/忘记|上下文|记不住|过长|token/i,'context length 上下文'],
    [/存档|保存不了|无法保存|保存失败/,'chat save 聊天 保存'],
    [/美化|气泡|换肤/,'ui customization 界面 自定义'],
    [/世界书|设定集/,'world info 世界书'],
    [/说话|开聊|第一次|怎么聊/,'quick start 入门 聊天'],
    [/安卓|termux/,'Android 安卓'],
    [/苹果电脑|macos/i,'LinuxMacOS 苹果电脑'],
    [/字体|字号|壁纸|聊天背景|背景图/,'字体 界面外观'],
    [/语音|朗读/,'tts speech 语音'],
    [/预设|文风|preset/i,'预设 提示词'],
    [/角色扮演|面具|persona/i,'身份 面具'],
    [/正则|替换/,'regex 正则'],
];

const sections=new WeakMap();
function split(page){
    if(!sections.has(page)){
        const blocks=page.content.split(/\n(?=#{1,5}\s)/).map(text=>({heading:(text.match(/^#{1,5}\s+(.+)$/m)?.[1]||'').toLowerCase(),text,lower:text.toLowerCase()}));
        sections.set(page,blocks);
    }
    return sections.get(page);
}
export function retrieve(pages,question,max=5){
    const query=question.normalize('NFKC').toLowerCase().slice(0,280);
    const tokens=tokenize(query).filter(item=>!/^(怎么|如何|我的|一下|怎么办|什么|问题|请问|酒馆|可以|为什么|报错|了吧|在哪里|哪里|怎样|想要|能不能)$/.test(item));
    for(const [match,extra] of bridges)if(match.test(query))tokens.push(...extra.toLowerCase().split(' '));
    if(!tokens.length)return [];
    const words=[...new Set(tokens)];
    const hits=pages.map(page=>{
        const title=(page.title+' '+(page.guide||'')+' '+(page.searchTitle||'')).toLowerCase();
        let top={score:0,excerpt:''};
        for(const block of split(page)){
            let score=0;
            for(const word of words){
                const pos=block.lower.indexOf(word);
                if(pos>=0)score+=3;
                if(block.heading.includes(word))score+=12;
                if(title.includes(word))score+=6;
                if(page.title.toLowerCase().includes(word))score+=8;
                if(page.searchTitle?.toLowerCase()===word)score+=20;
            }
            if(score>top.score){
                const sentences=block.text.replace(/```[\s\S]*?```/g,'').split(/(?:[。！？]+|\n)/)
                    .map(line=>chineseAnswer(line.replace(/!?\[([^\]]*)\]\([^)]+\)/g,'$1').replace(/[*#`>]/g,'').trim()))
                    .filter(line=>line.length>=10&&line.length<=150&&!/[<>{}|]/.test(line));
                const relevant=sentences.find(line=>words.some(word=>line.includes(word)));
                top={score,excerpt:relevant?relevant+'。':page.guide||page.content};
            }
        }
        return {page,...top};
    }).filter(hit=>hit.score>0).sort((first,second)=>second.score-first.score);
    return hits.filter(hit=>hit.score>=hits[0].score*0.6).slice(0,max);
}
