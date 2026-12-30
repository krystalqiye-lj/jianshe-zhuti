const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const source = fs.readFileSync(require('node:path').join(__dirname,'../index.js'),'utf8');
const section = (from,to) => source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
const {roundKeys,mergeRounds} = require('../chat-rounds.js');
const key='lanjiu_lumeow_ui';
const iso=i=>new Date(Date.UTC(2026,0,1,1,1,1,i));
const user=i=>({is_user:true,send_date:iso(i),mes:'测试问题'});
const reply=i=>({is_user:false,send_date:iso(500+i),gen_started:iso(i),gen_finished:iso(500+i),mes:'测试回答'});
const json=value=>JSON.parse(JSON.stringify(value));
const greeting=()=>({mes:'开场',swipe_id:0,swipes:['开场','另一个开场']});

function fixture(chat=[], saved={}) {
  const settings={stats:saved}, files=new Map(), listeners=[], bus=new EventEmitter(), writes=[];
  const host={chat,chatId:'one',chatMetadata:{},characterId:0,characters:[{avatar:'a.png'},{avatar:'b.png'}],
    eventSource:bus, eventTypes:new Proxy({},{get:(_,name)=>name}),saveSettingsDebounced:()=>writes.push(json(settings.stats))};
  const env={ctx:()=>host,preferences:()=>settings,KEY:key,roundKeys,mergeRounds,listeners,root:null,
    characterEntries:()=>host.characters.map(c=>({c})),selected:()=>host.characters[host.characterId],
    sessionData:new Map(),countPromises:new Map(),disposed:false,
    post:async(url,data)=>{
      if (url==='/api/characters/chats') return [...files.keys()].map(name=>({file_name:name+'.jsonl',chat_items:files.get(name).length}));
      assert.equal(url,'/api/chats/get');
      return json(files.get(data.file_name));
    }};
  const api=vm.runInNewContext([
    section('  function chatFile(', '  function archiveTitle('),
    section('  function branchSession(', '  function branchAssertSession('),
    section('  function roundTotal(', '  async function rememberChat('),
    section('  function applyArchiveCount(', '  function scheduleCounts('),
    'mountRoundCounter(ctx());({usageTotals,roundTotal,updateCount,applyArchiveCount,archiveFacts})',
  ].join('\n'),env);
  return {host,env,api,settings,writes,files,emit:bus.emit.bind(bus),
    count:()=>api.roundTotal(env.selected()) || 0,
    refresh:async()=>{env.sessionData.clear();api.archiveFacts.clear();await api.updateCount(env.selected());}};
}

test('opening, instructions, notices, empty user, missing or failed reply never count',()=>{
  for(const invalid of [[],[greeting()],[user(1)],[{is_user:true,mes:''},reply(1)],...[
    {mes:'...'},{mes:' '},{mes:'hidden',is_system:true},{mes:'tool',extra:{type:'tool'}},
    {mes:'error',extra:{error:true}},{mes:'拦截',extra:{bbs_internal_notice:true}},
    {mes:'旁白',extra:{type:'narrator'}},{mes:'manual',extra:{api:'manual'}}].map(m=>[greeting(),user(1),m])]) {
    assert.equal(roundKeys(invalid).size,0);
  }
  assert.equal(roundKeys([user(1),user(2),{is_system:true,mes:'note'},reply(2),reply(3)]).size,1);
  assert.equal(roundKeys([user(1),reply(2)].map(m=>({...m,is_system:true,extra:{bbs_hidden:true}}))).size,1);
});

test('one reply per generation, no double count from live Date, JSON and repeated delivery',()=>{
  const f=fixture([greeting(),user(1)]);
  f.emit('GENERATION_STARTED','normal',{},false);
  f.host.chat.push(reply(123));
  f.emit('MESSAGE_RECEIVED',2,'normal');
  f.emit('MESSAGE_RECEIVED',2,'normal');
  f.host.chat=json(f.host.chat);
  f.emit('CHAT_CHANGED');
  assert.equal(f.count(),1);
  f.emit('GENERATION_STARTED','regenerate');
  f.host.chat[2]=reply(124);
  f.emit('MESSAGE_RECEIVED',2,'normal');
  assert.equal(f.count(),2);
  assert.equal(JSON.stringify(f.settings).includes('测试'),false);
  assert.equal(f.writes.length,2);
});

test('10 replies and 5 rerolls, delete three then delete save, reload and send again',async()=>{
  const f=fixture([greeting()]);
  for(let i=1;i<=10;i++){
    f.host.chat.push(user(i));
    f.emit('GENERATION_STARTED','normal');
    f.host.chat.push(reply(i));
    f.emit('MESSAGE_RECEIVED',i*2,'normal');
  }
  for(let i=11;i<=15;i++){
    f.emit('GENERATION_STARTED','regenerate');
    f.host.chat[20]=reply(i);
    f.emit('MESSAGE_RECEIVED',20,'normal');
  }
  assert.equal(f.count(),15);
  f.host.chat.splice(-6);
  f.files.set('one',[{chat_metadata:{}},...f.host.chat]);
  await f.refresh();
  assert.equal(f.count(),15);
  assert.equal(f.settings.stats['a.png'].chats,1);
  f.files.clear();await f.refresh();
  assert.equal(f.settings.stats['a.png'].chats,0);
  const restored=fixture([greeting(),user(16)],json(f.settings.stats));
  assert.equal(restored.count(),15);
  restored.host.chat.push(reply(16));restored.emit('MESSAGE_RECEIVED',2,'normal');
  assert.equal(restored.count(),16);
});

test('single batch candidates share one generation, new native reroll adds one, empty overswipe adds none',()=>{
  const m={...reply(3),swipes:['测试回答','B'],swipe_info:[reply(3),reply(3)],swipe_id:0};
  const f=fixture([greeting(),user(1),m]);
  assert.equal(f.count(),1);
  m.swipe_id=2;delete m.gen_started;delete m.gen_finished;
  f.emit('GENERATION_STARTED','swipe');
  assert.equal(f.count(),1);
  Object.assign(m,reply(4));m.swipes.push(m.mes);
  f.emit('MESSAGE_RECEIVED',2,'swipe');
  assert.equal(f.count(),2);
  m.swipe_info.push(reply(4));
  Object.assign(m,reply(3),{swipe_id:0});
  f.emit('MESSAGE_SWIPED',2);
  f.emit('CHAT_CHANGED');
  assert.equal(f.count(),2);
});

test('parked children follow their own users, ignore orphan records and duplicated live versions',()=>{
  const tagged=(m,id)=>({...m,lanjiuBranchVersions:[{id}]});
  const chat=[tagged(greeting(),'intro'),tagged(user(1),'u'),tagged(reply(2),'r')];
  const parked=[
    {id:'r3',parentId:'u2',message:reply(4)},
    {id:'u2',parentId:'r2',message:user(5)},
    {id:'r2',parentId:'u',message:reply(3)},
    {id:'r',parentId:'u',message:reply(2)},
    {id:'introAlt',parentId:null,message:reply(8)},
    {id:'missing',parentId:'unknown',message:reply(9)}];
  const original=json({chat,parked});
  assert.equal(roundKeys(chat,parked).size,3);
  assert.deepEqual(json({chat,parked}),original);
});

test('old stats replaced on backfill, multiple archives and a shared prefix count once, no chat write',async()=>{
  const f=fixture([] ,{'a.png':{rounds:77,chats:3}});
  assert.equal(f.api.roundTotal(f.env.selected()),null);
  const file=[{chat_metadata:{}},greeting(),user(1),reply(2)];
  f.files.set('one',file);
  f.files.set('branch',[...file,user(3),reply(4)]);
  f.files.set('preview',[{chat_metadata:{}},greeting()]);
  await f.refresh();await f.refresh();
  assert.equal(f.count(),2);
  assert.equal(f.settings.stats['a.png'].chats,2);
  f.host.characterId=1;f.host.chat=[user(1),reply(2)];f.emit('CHAT_CHANGED');
  assert.equal(f.count(),1);
  assert.equal(f.api.usageTotals().rounds,3);
  f.emit('CHARACTER_RENAMED','b.png','new.png');f.host.characters[1].avatar='new.png';
  assert.equal(f.count(),1);
  assert.equal(f.settings.stats['b.png'],undefined);
  f.host.groupId='group';f.host.chat.push(user(5),reply(6));f.emit('MESSAGE_RECEIVED',3);
  assert.equal(f.count(),1);
});

test('stopped and aborted streams, continued text and failed continuation remain excluded on disk',async()=>{
  for (const kind of ['stopped','aborted','continue','failed-continue']) {
    const continued=kind.includes('continue');
    const f=fixture([greeting(),user(1),reply(2)]);
    if (!continued) f.host.chat.push(user(3));
    f.emit('GENERATION_STARTED',continued?'continue':'normal');
    if (continued) Object.assign(f.host.chat.at(-1),reply(4));
    else f.host.chat.push(reply(4));
    const i=f.host.chat.length-1;
    if (!continued) f.host.streamingProcessor={messageId:i,timeStarted:iso(4),isFinished:true,abortController:{signal:{aborted:true}}};
    if (kind==='stopped') f.emit('GENERATION_STOPPED');
    f.emit('GENERATION_ENDED');
    if (kind!=='failed-continue') f.emit('MESSAGE_RECEIVED',i,continued?'continue':'normal');
    f.host.streamingProcessor=null;
    f.files.set('one',[{chat_metadata:{}},...f.host.chat]);
    await f.refresh();
    assert.equal(f.count(),1,kind);
  }
});

test('imports with one repeated send timestamp or missing dates preserve separate rounds',()=>{
  for(const send_date of [iso(2),undefined]) {
    const chat=Array.from({length:6},(_,i)=>({is_user:i%2===0,send_date,mes:'重复'}));
    assert.equal(roundKeys(chat).size,3);
  }
});

test('an undated native version keeps its identity when parked and revisited',()=>{
  const q={is_user:true,mes:'旧问题',lanjiuBranchVersions:[{id:'u'}]};
  const answer={mes:'B',swipes:['A','B'],swipe_id:1,lanjiuBranchVersions:[{id:'a'},{id:'b'}]};
  const parked=['a','b'].map((id,i)=>({id,parentId:'u',index:1,family:['a','b'],message:{mes:answer.swipes[i],swipes:[answer.swipes[i]],swipe_id:0}}));
  const before=roundKeys([q,answer]);
  assert.equal(before.size,2);
  assert.deepEqual(roundKeys([q],parked),before);
  assert.deepEqual(roundKeys([q,answer],parked),before);
});

test('every card has a single right-aligned sparkle bubble and numeric total, also on live repaint',()=>{
  const {JSDOM}=require('jsdom');
  const doc=new JSDOM('<main id="lj-root"></main>').window.document;
  const root=doc.querySelector('main');
  const c={name:'示例',avatar:'role.png',data:{}},settings={stats:{[c.avatar]:{replyIds:[]}}};
  const env={root,preferences:()=>settings,route:'home',escapeHtml:v=>v,description:()=>'',avatar:()=>'',tags:()=>[],
    sortedCharacters:()=>[{c,id:0}]};
  const api=vm.runInNewContext([section('  const paths = {','  const ctx ='),section('  function roundTotal(','  function noteReplies('),
    section('  function cards()', '  function homePage('),'({cards,paintCounts})'].join('\n'),env);
  root.innerHTML=api.cards();
  assert.equal(root.querySelectorAll('.lj-card-stats svg').length,1);
  assert.equal(root.querySelector('.lj-card-stats').textContent,'0');
  settings.stats[c.avatar].replyIds=new Array(172859);
  api.paintCounts(c);
  assert.equal(root.querySelector('.lj-card-stats').textContent,'172859');
  assert.equal(root.querySelector('[data-round-number]').getAttribute('aria-label'),'累计聊天172859 轮');
  assert.equal(root.querySelectorAll('.lj-card-stats svg').length,1);
});
