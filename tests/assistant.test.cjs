// Run with Node 22.12+ from a checkout. No real model, chat, or network access.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {join}=require('node:path');
const assistant=join(__dirname,'..','assistant');
test('home searches open one relevant theme action, including natural Chinese',async()=>{
    const {findActions}=await import('../assistant/finder.js');
    const width={title:'阅读宽度',action:'field',field:'chat_width_slider',keywords:'阅读宽度',key:'users'};
    const fields=[width,{...width,field:'chat_width_slider_counter'}];
    for(const [query,expected] of Object.entries({
        '回复太短':'length','怎么才能聊':'guide','新手指引':'guide','角色管理':'manage',
        '换封面':'cover','开场白':'story','记忆':'memory','API':'api','世界书怎么用':'world',
        '角色卡怎么导入':'imports','怎么导入世界书':'imports','导入预设':'imports',
        '全局世界书':'global','字号':'font','阅读宽度':'field','面具':'persona',
        '首页横幅':'banner','正则':'regex','快捷回复':'quick','中文手册':'manual','报错排查':'diagnosis',
    })){
        const result=findActions(query,fields);
        assert.equal(result[0]?.action,expected,query);
        assert.equal(result.filter(v=>v.action===expected).length,1,query);
    }
    assert.deepEqual(findActions('  '),[]);
    assert.deepEqual(findActions('Seraphina'),[]);
});
test('manual and diagnostics stay local, questions require a separate intentional call',async t=>{
    const html=await readFile(join(assistant,'help-library.json'),'utf8');
    const {searchHelp,diagnoseError,askHelp}=await import('../assistant/help.js');
    const transport=t.mock.method(globalThis,'fetch',async url=>{
        assert.equal(new URL(url).pathname.split('/').at(-1),'help-library.json');
        return new Response(html);
    });
    for(const term of ['世界书','预设','API 连接']){
        const rows=await searchHelp(term);
        assert.ok(rows.some(v=>v.url && new URL(v.url).origin==='https://github.com'),term);
    }
    assert.equal(transport.mock.callCount(),1);
    const err=diagnoseError('HTTP 401 Unauthorized');
    assert.equal(err.action,'api');
    assert.match(err.title,/验证/);
    let calls=0;
    const ctx={onlineStatus:'connected',mainApi:'openai',
        chatCompletionSettings:{chat_completion_source:'openai'},
        getChatCompletionModel:()=> 'test-model',
        get chat(){throw Error('private chat was accessed');},
        get characters(){throw Error('private character was accessed');},
        ChatCompletionService:{processRequest:async payload=>{
            calls++;
            assert.equal(payload.messages.length,2);
            assert.doesNotMatch(JSON.stringify(payload),/PRIVATE|sensitivevalue/);
            return {content:'打开世界书库。'};
        }}};
    const rows=await searchHelp('世界书怎么用');
    assert.match(await askHelp('密钥=sensitivevalue',ctx,rows),/停止发送/);
    assert.equal(calls,0);
    assert.equal(await askHelp('世界书怎么用',ctx,[{title:'PRIVATE',text:'PRIVATE'},...rows]),'打开世界书库。');
    assert.equal(calls,1);
});
test('old standalone workspace checks its app slot before rendering, without disabling other extensions',async()=>{
    const source=await readFile(join(assistant,'..','index.js'),'utf8');
    const guard=source.slice(source.indexOf('  let workspaceSlot;'),source.indexOf('  let finder, finderReady;'));
    const settings={lanjiu_lumeow_ui:{enabled:true},disabledExtensions:[]};
    const name='third-party/tavern-search-workspace';
    let slot=null;
    const D={body:{append(el){slot=el;}},createElement(){return {setAttribute(){},remove(){slot=null;}};}};
    const events={once(type,fn){this[type]=fn;}};
    const release=Function('D','ctx','KEY','extensionHost','eventSource','event_types','$',
        guard+';return releaseWorkspaceSlot;')(D,()=>({extensionSettings:settings}),'lanjiu_lumeow_ui',{extensionNames:[name]},events,{APP_INITIALIZED:'init'},()=>slot);
    events.init();
    assert.equal(slot.id,'ts-app');
    assert.equal(slot.hidden,true);
    assert.deepEqual(settings.disabledExtensions,[]);
    release();assert.equal(slot,null);
    settings.lanjiu_lumeow_ui.enabled=false;events.init();assert.equal(slot,null);
    settings.lanjiu_lumeow_ui.enabled=true;settings.disabledExtensions.push(name);events.init();assert.equal(slot,null);
    const original={id:'ts-app'};slot=original;settings.disabledExtensions=[];events.init();release();assert.equal(slot,original);
});
