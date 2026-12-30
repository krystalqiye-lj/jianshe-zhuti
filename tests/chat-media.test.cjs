const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {setImmediate:flush}=require('node:timers/promises');
const {JSDOM}=require('jsdom');
const {installChatMedia,mediaProblem}=require('../chat-media.js');
const {roundKeys}=require('../chat-rounds.js');

function fixture(t) {
    const {window:w}=new JSDOM(`<main><div id="send_form">
        <form id="file_form" class="displayNone"><input type="file" multiple id="file_form_input"></form>
        <div><textarea id="send_textarea"></textarea><div id="rightSendForm">
        <div id="send_but"></div><button id="more"></button></div></div>
        </div></main>`,{pretendToBeVisual:true});
    const get=s=>w.document.querySelector(s),all=s=>[...w.document.querySelectorAll(s)];
    const queries=[], urls=new Set(), notices=[];
    const host={
        mainApi:'openai',chat:[],chatCompletionSettings:{media_inlining:true},
        eventTypes:new Proxy({},{get:(_,n)=>n}),eventSource:new EventEmitter(),
        stopGeneration(){queries.push('stop');}, async saveChat(){queries.push('save');},
    };
    const api={isImageInliningSupported:()=>true,isAudioInliningSupported:()=>true};
    const input=get('#send_textarea'), native=get('#file_form_input'), send=get('#send_but');
    let chat='alice', i=0;
    Object.defineProperty(native,'files',{value:[],writable:true});
    get('#file_form').addEventListener('reset',()=>{native.files=[];});
    w.DataTransfer=class {
        files=[];
        items={add:file=>this.files.push(file)};
    };
    w.URL.createObjectURL=()=>{const url='blob:test'+i++; urls.add(url);return url;};
    w.URL.revokeObjectURL=url=>urls.delete(url);
    let click;
    const add=send.addEventListener.bind(send);
    send.addEventListener=(name,fn,opts)=>{
        if(name==='click' && opts.capture) click=fn;
        add(name,fn,opts);
    };
    const composer=installChatMedia({
        window:w,context:()=>host,api,scope:()=>chat,blocked:()=>false,more:get('#more'),
        toast:msg=>notices.push(msg),openTools:()=>queries.push('tools'),
        sendMessage:async()=>{queries.push(native.files.map(f=>f.name));await host.send?.();},
    });
    function choose(count=1,camera=false){
        composer.toggle();
        get('[data-lj-source='+(camera?'camera':'album')+']').click();
        const picker=get(camera?'input[capture]':'.lj-media-tray input[multiple]');
        Object.defineProperty(picker,'files',{configurable:true,value:
            Array.from({length:count},()=>new w.File(['a'],'photo'+(i++)+'.png',{type:'image/png'}))});
        picker.dispatchEvent(new w.Event('change'));
    }
    const submit=()=>click({isTrusted:true,detail:0,preventDefault(){},stopImmediatePropagation(){}});
    const change=()=>{chat='bob';host.eventSource.emit('CHAT_CHANGED');composer.sync();};
    t.after(()=>{composer.dispose();w.close();});
    return {get,all,host,api,change,composer,submit,choose,w,queries,notices,urls,input,native,send};
}

test('album, camera, preview removal, Enter shortcuts and scripted clicks do not submit drafts',async t=>{
    const f=fixture(t);
    f.input.value='这两张哪个好？';
    f.choose(2);f.choose(1,true);
    assert.equal(f.all('.lj-picked img').length,3);
    assert.equal(f.urls.size,3);
    f.get('.lj-unpick').click();
    assert.equal(f.urls.size,2);
    let hotkeys=0;
    f.w.document.addEventListener('keydown',()=>hotkeys++);
    for(const props of [{},{ctrlKey:true},{isComposing:true},{shiftKey:true}]){
        f.input.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,...props}));
    }
    f.send.click();
    f.host.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{});
    await flush();
    assert.equal(hotkeys,0);
    assert.deepEqual(f.queries,[]);
    assert.equal(f.input.value,'这两张哪个好？');
    assert.equal(f.native.files.length,0);
    assert.equal(f.urls.size,2);
    f.change();
    assert.equal(f.urls.size,0);
    assert.equal(f.all('.lj-picked').length,0);
    f.input.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.equal(hotkeys,1);
});

test('only a confirmed send supplies all selected images to the host; gallery is local to that message',async t=>{
    const f=fixture(t);
    f.choose(3);
    f.all('.lj-unpick')[1].click();
    f.host.send=async()=>{
        f.host.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{});
        f.host.chat.push({is_user:true,mes:'',extra:{media_display:'gallery',
            media:f.native.files.map(file=>({type:'image',url:file.name}))}});
        f.get('#file_form').reset();
        f.host.eventSource.emit('MESSAGE_SENT',0);
    };
    await f.submit();await flush();
    assert.deepEqual(f.queries,[['photo0.png','photo2.png'],'save']);
    assert.equal(f.host.chat[0].extra.media_display,'list');
    assert.equal(f.urls.size,0);
    assert.equal(f.native.files.length,0);
    assert.equal(f.get('.lj-media-preview').hidden,true);
});

test('unsupported model, slash commands, rapid double activation and rejected sends keep drafts isolated',async t=>{
    const f=fixture(t);
    f.choose();
    f.api.isImageInliningSupported=()=>false;
    await f.submit();
    assert.match(f.notices.at(-1),/看图/);
    f.api.isImageInliningSupported=()=>true;
    f.input.value=' /help';
    await f.submit();
    assert.match(f.notices.at(-1),/指令/);
    assert.equal(f.native.files.length,0);
    f.input.value='';
    f.host.send=async()=>{await flush();throw Error('offline');};
    await Promise.all([f.submit(),f.submit()]);
    await flush();
    assert.deepEqual(f.queries,[['photo0.png']]);
    assert.equal(f.native.files.length,0);
    assert.equal(f.all('.lj-picked').length,1);
    assert.equal(f.urls.size,1);
});

test('audio preflight can distinguish old hosts, disabled attachments and unsupported models',t=>{
    const f=fixture(t);
    assert.equal(mediaProblem(f.host,f.api,true),'');
    assert.match(mediaProblem(f.host,{},true),/升级酒馆/);
    f.api.isAudioInliningSupported=()=>false;
    assert.match(mediaProblem(f.host,f.api,true),/支持音频/);
    f.host.chatCompletionSettings.media_inlining=false;
    assert.match(mediaProblem(f.host,f.api,true),/把附件发给模型/);
    f.host.onlineStatus='no_connection';
    assert.match(mediaProblem(f.host,f.api,true),/连接/);
});

test('one reply to an audio-only or multi-photo message adds one round',()=>{
    for (const types of [['audio'],['image','image'],['image','audio']]){
        const messages=[{is_user:true,mes:'',extra:{media:types.map(type=>({type,url:'test'}))}}];
        assert.equal(roundKeys(messages).size,0);
        messages.push({is_user:false,mes:'收到了'});
        assert.equal(roundKeys(messages).size,1);
    }
});

test('both skins keep the tools on the second row while focused or holding a draft',t=>{
    const f=fixture(t), form=f.get('#send_form');
    const writing=()=>form.classList.contains('lj-writing');
    const setText=text=>{
        f.input.value=text;
        f.input.dispatchEvent(new f.w.Event('input',{bubbles:true}));
    };
    for(const skin of ['lumeow','mufy']){
        f.w.document.body.classList.toggle('lj-chat-mufy',skin==='mufy');
        assert.equal(writing(),false);
        f.input.focus();
        assert.equal(writing(),true);
        assert.equal(form.classList.contains('lj-ready-send'),false);
        setText('第一行\n第二行');
        f.input.blur();
        assert.equal(writing(),true);
        f.input.focus();
        setText('');
        assert.equal(writing(),true);
        f.input.blur();
        assert.equal(writing(),false);
        f.choose();
        assert.equal(writing(),true);
        f.get('.lj-unpick').click();
        assert.equal(writing(),false);
        assert.equal(f.queries.length,0);
    }
});
