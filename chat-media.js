import { createVoiceCapture } from './voice-capture.js';

const paths = {
    mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>',
    stop:'<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
    camera:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
    album:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
    file:'<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h6m-6 4h4"/>',
    more:'<path d="M4 5h16v12H9l-5 4zM8 10h8m-8 3h5"/>',
    close:'<path d="M6 6l12 12M6 18 18 6"/>',
};
const glyph = name => '<svg aria-hidden="true" viewBox="0 0 24 24">' + paths[name] + '</svg>';
const isPhoto = f => f.type.startsWith('image/');
const isVoice = f => f.type.startsWith('audio/');
const pickerFormats = 'image/jpeg,image/png,image/webp,image/gif,image/bmp';
const photoTypes = new Map([['jpeg','jpg'],['png','png'],['webp','webp'],['gif','gif'],['bmp','bmp']]);

// These are the same checks the host runs when assembling its prompt. A proxy
// accepting the request is still responsible for passing the audio to its model.
export function mediaProblem(context, api, audio) {
    if (context.onlineStatus === 'no_connection') return '模型还没连接。请先在「模型连接」中连接服务商。';
    if (context.mainApi !== 'openai') return '请先在「模型连接」中选择支持' + (audio?'听语音':'看图') + '的聊天补全模型。';
    const options = context.chatCompletionSettings || {};
    if ((options.media_inlining ?? (audio ? options.audio_inlining : options.image_inlining)) === false) {
        const label=options.media_inlining===false?'把附件发给模型':audio?'把语音发给模型':'把图片发给模型';
        return '请在预设库的「当前接口的高级生成选项」里打开「'+label+'」。';
    }
    const check = audio ? api.isAudioInliningSupported : api.isImageInliningSupported;
    if (typeof check !== 'function') return audio ? '这个酒馆版本无法直接发送语音，请升级酒馆后再试。' : '';
    try {
        if (check()) return '';
    } catch { return '暂时无法确认模型能力，请等连接完成后再试。'; }
    return audio ? '当前连接无法把原声发给模型，请换用支持音频输入的模型。' : '当前连接无法把图片发给模型，请换用支持看图的模型。';
}

export function installChatMedia({window:W, context, api, sendMessage, scope, blocked, toast, more, openTools}) {
    const D = W.document;
    const input = D.getElementById('send_textarea');
    const send = D.getElementById('send_but');
    const form = D.getElementById('send_form');
    const native = D.getElementById('file_form_input');
    const files = D.getElementById('file_form');
    const row = input?.parentElement;
    if (!row || !form || !send || !native || !files || !more) return null;

    const abort = new W.AbortController();
    const on = (target, name, fn, capture=false) => target.addEventListener(name,fn,{capture,signal:abort.signal});
    const make = (tag,cls,html='') => {
        const el=D.createElement(tag);
        if (tag==='button') el.type='button';
        if (cls) el.className=cls;
        if (html) el.innerHTML=html;
        return el;
    };
    const mic = make('button','lj-mic',glyph('mic')+glyph('stop'));
    const tray = make('div','lj-media-tray',
        '<div class="lj-tray-title">添加到消息</div><div class="lj-tray-actions">'+
        [['camera','相机'],['album','相册'],['file','文件'],['more','聊天操作']].map(([key,title])=>
            '<button type="button" data-lj-source="'+key+'">'+glyph(key)+title+'</button>').join('')+'</div>');
    tray.id='lj-media-tray';
    tray.hidden=true;
    const preview = make('div','lj-media-preview');
    preview.hidden=true;
    const recorder = make('div','lj-recorder',
        '<div class="lj-rec-line"><span class="lj-level" aria-hidden="true">'+'<i></i>'.repeat(9)+'</span>'+
        '<time>0:00</time><span class="lj-rec-status" role="status"></span><button type="button">取消</button></div>');
    recorder.hidden=true;
    const status=recorder.querySelector('[role=status]'), time=recorder.querySelector('time');
    const meter=recorder.querySelector('.lj-level');
    const previousParent=more.parentElement, previousNext=more.nextSibling;
    const oldTitle=more.title, oldLabel=more.getAttribute('aria-label');
    const sendLabel=send.getAttribute('aria-label'),sendTitle=send.title;
    send.setAttribute('aria-label','发送');
    send.title='发送';
    row.insertBefore(more,input);
    more.setAttribute('aria-controls',tray.id);
    more.setAttribute('aria-expanded','false');
    more.title='添加图片、文件或打开聊天操作';
    more.setAttribute('aria-label',more.title);
    send.before(mic);
    files.after(preview,recorder);
    form.after(tray);
    form.classList.add('lj-composer');
    let voiceScope='', pending=null, picking='', owner='', signature=null;
    // Keep photos and recordings out of Tavern's file input until an explicit
    // send. Commands, Enter and background generation cannot pick up a draft.
    let draft=[];
    let disposed=false;
    const urls=[];
    const nativeFiles=()=>Array.from(native.files||[]);
    const attachments=()=>[...nativeFiles(),...draft];
    const current=()=>!disposed && scope();
    const cannotSend=()=>!current() || blocked() || !!context().streamingProcessor || D.body.dataset.generating==='true';
    const picker = camera => {
        const el=make('input','');
        el.type='file';
        el.accept=camera?'image/*':pickerFormats;
        if (camera) el.setAttribute('capture','environment');
        else el.multiple=true;
        el.hidden=true;
        tray.append(el);
        on(el,'change',()=>{
            const photos=Array.from(el.files||[]);
            el.value='';
            if (!photos.length || !picking || picking!==current()) return;
            if (photos.some(f=>!photoTypes.has(f.type.split('/')[1]) || !isPhoto(f) || !f.size)) {
                toast('这次没有添加图片，请选择非空的常见照片或截图。苹果原图可先转成普通照片。');
                return;
            }
            // The server derives the format from the extension, not the MIME type.
            stage(photos.map(f=>{
                const ext=photoTypes.get(f.type.split('/')[1]);
                return f.name.toLowerCase().endsWith('.'+ext) ? f :
                    new W.File([f],f.name.replace(/\.[^.]+$/,'')+'.'+ext,{type:f.type,lastModified:f.lastModified});
            }));
        });
        return el;
    };
    const album=picker(false), camera=picker(true);

    function showTray(show) {
        tray.hidden=!show;
        more.setAttribute('aria-expanded',String(show));
        more.setAttribute('aria-label',show?'收起附件和聊天操作':more.title);
    }
    function draftState() {
        const ready=!!input.value || draft.length>0 || !!native.files?.length;
        form.classList.toggle('lj-ready-send',ready);
        form.classList.toggle('lj-writing',ready || D.activeElement===input);
    }
    function pausePreviews() {
        for (const a of preview.querySelectorAll('audio')) if (!a.paused) a.pause();
    }
    function clearPreviews() {
        pausePreviews();
        preview.replaceChildren();
        preview.hidden=true;
        files.classList.remove('lj-media-replaced');
        for(const url of urls.splice(0))W.URL.revokeObjectURL(url);
    }
    function showPreview() {
        if (disposed) return;
        draftState();
        const list=attachments();
        if (signature && signature.length===list.length && list.every((f,i)=>f===signature[i])) return;
        signature=list;
        clearPreviews();
        if (!list.length) { owner='';return; }
        if (!list.some(f=>isPhoto(f)||isVoice(f))) return;
        owner=owner || current();
        for (const [index,file] of list.entries()) {
            const item=make('div','lj-picked');
            if (isPhoto(file) || isVoice(file)) {
                const url=W.URL.createObjectURL(file);
                urls.push(url);
                if (isPhoto(file)) {
                    const img=make('img','');
                    img.alt=file.name;
                    img.src=url;
                    const zoom=make('button','lj-zoom');
                    zoom.setAttribute('aria-label','预览第 '+(index+1)+' 张图片');
                    zoom.append(img);
                    zoom.onclick=()=>openPhoto(url);
                    item.append(zoom);
                } else {
                    const audio=make('audio','');
                    audio.controls=true;
                    audio.preload='metadata';
                    audio.src=url;
                    audio.setAttribute('aria-label','试听待发送的语音');
                    item.append(audio);
                }
            } else item.textContent=file.name;
            const remove=make('button','lj-unpick',glyph('close'));
            remove.setAttribute('aria-label','移除'+(isVoice(file)?'语音':file.name));
            remove.onclick=()=>{
                const originals=nativeFiles();
                if (index<originals.length) {
                    originals.splice(index,1);
                    if (originals.length) setNative(originals);
                    else files.reset();
                } else draft.splice(index-originals.length,1);
                showPreview();
            };
            item.append(remove);
            preview.append(item);
        }
        preview.hidden=false;
        files.classList.add('lj-media-replaced');
    }
    let lightbox;
    function openPhoto(url) {
        lightbox=make('dialog','lj-photo-lightbox','<button type="button" aria-label="关闭大图">'+glyph('close')+'</button><img alt="待发送的图片">');
        lightbox.querySelector('img').src=url;
        D.body.append(lightbox);
        const el=lightbox;
        el.onclick=()=>el.close();
        el.onclose=()=>el.remove();
        el.showModal();
    }
    function setNative(list) {
        try {
            const transfer=new W.DataTransfer();
            list.forEach(file=>transfer.items.add(file));
            native.files=transfer.files;
            if (native.files.length!==list.length) throw Error('附件未写入');
        } catch {
            toast('浏览器无法添加附件。请更新浏览器，或点「文件」使用酒馆自带的选择器。');
            return false;
        }
        files.classList.remove('displayNone');
        return true;
    }
    function stage(list) {
        if (!current() || blocked() || (owner && owner!==current())) {
            toast('正在切换聊天，未添加附件。请在目标聊天重新选择。');
            return false;
        }
        const existing=attachments();
        if (!native.multiple && existing.length+list.length>1) {
            toast('这个酒馆版本一次只能发一张图片。');
            return false;
        }
        draft.push(...list);
        showPreview();
        preview.scrollLeft=preview.scrollWidth;
        return true;
    }
    function problem(list) {
        if (owner && owner!==current()) return '聊天已切换，请重新选择附件。';
        if (list.some(isVoice)) {
            const error=mediaProblem(context(),api,true);
            if (error) return error;
        }
        if (list.some(isPhoto)) return mediaProblem(context(),api,false);
        return '';
    }
    function canStart() {
        showTray(false);
        if (cannotSend()) {toast('请等当前回复或存档处理完成，再按住说话。');return false;}
        const error=mediaProblem(context(),api,true);
        if (error) {toast(error);return false;}
        pausePreviews();
        voiceScope=current();
        return true;
    }
    function ready(file) {
        if (!voiceScope || voiceScope!==current() || D.hidden) return;
        stage([file]);
    }
    function updateRecorder({phase,seconds,level,cancelArmed,handsFree}) {
        const busy=phase!=='idle';
        const tapStop=!!handsFree && phase==='recording';
        form.classList.toggle('lj-recording',busy);
        recorder.hidden=!busy;
        recorder.classList.toggle('lj-cancel-armed',!!cancelArmed);
        mic.classList.toggle('lj-tap-stop',tapStop);
        mic.title=tapStop?'结束录音，加入草稿':'按住说话，松开后可以试听';
        mic.setAttribute('aria-label',tapStop?mic.title:busy?'正在录音':'按住说话');
        time.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
        meter.style.setProperty('--lj-level',String(level));
        const hint=phase==='requesting'?'请允许使用麦克风':phase==='processing'?'正在处理语音':
            cancelArmed?'松开取消':handsFree?'点停止后可试听':'松开可试听，上滑取消';
        if (status.textContent!==hint) status.textContent=hint;
    }
    const capture=createVoiceCapture({window:W,button:mic,canStart,onReady:ready,onState:updateRecorder,onError:toast});
    updateRecorder({phase:'idle',seconds:0,level:0});
    on(recorder.querySelector('button'),'click',capture.cancel);
    on(tray,'click',e=>{
        const key=e.target.closest('[data-lj-source]')?.dataset.ljSource;
        if (!key || !current()) return;
        showTray(false);
        if (key==='more') return openTools();
        picking=current();
        if (key==='file') {
            const attach=D.getElementById('attachFile');
            if (attach) attach.click();
            else if (native.files.length) toast('请先发送或移除已有附件。');
            else native.click();
            return;
        }
        (key==='camera'?camera:album).click();
    });
    on(input,'input',draftState);
    on(input,'focus',()=>{showTray(false);draftState();});
    on(input,'blur',draftState);
    on(D,'pointerdown',e=>{
        if (!tray.hidden && !tray.contains(e.target) && !more.contains(e.target)) showTray(false);
    },true);
    on(W,'keydown',e=>{
        if (!tray.hidden && e.key==='Escape') {
            e.preventDefault(); e.stopPropagation(); showTray(false); more.focus();
        }
    },true);

    // Paste, drag-and-drop and the native picker can also change the same FileList.
    // The host updates the form's title/class, sometimes without dispatching change.
    const watch=new W.MutationObserver(showPreview);
    watch.observe(files,{attributes:true,subtree:true,attributeFilter:['class','title']});
    on(files,'reset',()=>W.queueMicrotask(showPreview));
    on(native,'change',()=>W.queueMicrotask(showPreview));

    function hasMedia(list) {
        return list.some(f=>isPhoto(f)||isVoice(f));
    }
    // A long press can end where a new button appears. Require the pointer
    // to have started on Send, even if a touch browser synthesizes a late click.
    let pressedSend=false, submitting=false;
    on(W,'pointerdown',e=>{if (e.isPrimary) pressedSend=e.isTrusted && send.contains(e.target);},true);
    on(W,'pointercancel',()=>{pressedSend=false;},true);
    on(send,'click',async e=>{
        const activated=e.isTrusted && (!e.detail || pressedSend);
        pressedSend=false;
        if (!current()) return;
        const list=attachments();
        if (!capture.busy && !hasMedia(list) && !submitting) return;
        const reason=capture.busy?'请先结束录音。':!activated?'请点发送按钮发送附件。':
            input.value.trimStart().startsWith('/')?'请把斜杠指令和附件分开发送。':
            (submitting || cannotSend())?'请等待当前回复或存档处理完成。':problem(list);
        const originals=nativeFiles();
        if (reason || (draft.length && !setNative(list))) {
            e.preventDefault();e.stopImmediatePropagation();
            if (reason) toast(reason);
            return;
        }
        pausePreviews();
        if (!draft.length) return;
        const queued=draft;
        draft=[];
        // Older versions use only the native button listener. Newer versions
        // expose the very same send function, so we can also see early exits.
        if (typeof sendMessage!=='function') return;
        e.preventDefault();e.stopImmediatePropagation();
        submitting=true;
        const target=current();
        try {await sendMessage();}
        catch {toast('发送未完成，请先检查当前聊天和模型连接。');}
        finally {
            submitting=false;
            // A failed precheck may leave the files in Tavern's input. Take
            // only our unconsumed attachments back out of the shared form.
            const left=nativeFiles();
            if (!disposed && left.length===list.length && left.every((f,i)=>f===list[i])) {
                if (originals.length) setNative(originals);
                else files.reset();
                if (target===current()) draft=[...queued,...draft];
                showPreview();
            }
        }
    },true);
    on(input,'keydown',e=>{
        if (!current() || e.key!=='Enter' || (!capture.busy && !hasMedia(attachments()))) return;
        // Keep the newline / IME default, but not the host's Enter send shortcut.
        e.stopImmediatePropagation();
    },true);

    const initial=context();
    function listen(name,fn) {
        const type=initial.eventTypes?.[name];
        if(!type) return;
        initial.eventSource.on(type,fn);
        abort.signal.addEventListener('abort',()=>initial.eventSource.removeListener(type,fn));
    }
    // Recheck after any per-chat model/preset restoration. Only track the
    // current send, never reconfigure the user's global gallery preference.
    listen('GENERATION_AFTER_COMMANDS',(type,opts,dry)=>{
        if (dry || !current() || !['normal',undefined,''].includes(type) || opts?.automatic_trigger) return;
        const list=nativeFiles();
        if (!hasMedia(list)) return;
        const error=problem(list);
        if (error || capture.busy) {
            context().stopGeneration();
            toast(error || '请先结束录音。');
            return;
        }
        pending={scope:current(),count:list.filter(f=>isPhoto(f)||isVoice(f)).length};
    });
    listen('MESSAGE_SENT',async id=>{
        const batch=pending;
        pending=null;
        if (!batch || batch.scope!==current()) return;
        const host=context(), m=host.chat[id];
        if (!m?.is_user) return;
        const media=m.extra?.media;
        if (!media && batch.count===1 && m.extra?.image) return;
        if (!Array.isArray(media) || media.filter(f=>f?.url && ['image','audio'].includes(f.type)).length<batch.count) {
            host.stopGeneration();
            toast('附件没有全部上传成功，请检查聊天里的消息再重试。');
            return;
        }
        if (media.length>1 && m.extra.media_display!=='list') {
            m.extra.media_display='list';
            try {await host.saveChat();}
            catch {toast('多张附件的排列方式未保存，请检查存档。');}
        }
    });
    for (const event of ['GENERATION_STOPPED','GENERATION_ENDED']) listen(event,()=>{pending=null;});
    function clearChat() {
        capture.cancel();
        showTray(false);
        picking=voiceScope='';
        lightbox?.close();
        pending=null;
        draft=[];
        if (owner) {if(native.files.length)files.reset();owner='';}
        clearPreviews();
        signature=null;
    }
    listen('CHAT_CHANGED',clearChat);
    function sync() {
        if (disposed) return;
        if (!current()) {capture.cancel();pausePreviews();showTray(false);picking='';lightbox?.close();return;}
        if ((voiceScope && voiceScope!==current()) || (owner && owner!==current())) clearChat();
        showPreview();
    }
    sync();
    return {
        sync,
        toggle(){
            if (capture.busy || !current()) return;
            if (tray.hidden) input.blur();
            showTray(tray.hidden);
        },
        dispose(){
            disposed=true;
            abort.abort();watch.disconnect();capture.dispose();
            lightbox?.close();
            draft=[];
            clearPreviews();
            preview.remove();recorder.remove();mic.remove();tray.remove();
            form.classList.remove('lj-composer','lj-recording','lj-ready-send','lj-writing');
            if (more.isConnected) previousParent.insertBefore(more,previousNext?.parentElement===previousParent?previousNext:null);
            more.removeAttribute('aria-controls');
            more.removeAttribute('aria-expanded');
            if (sendLabel===null) send.removeAttribute('aria-label');
            else send.setAttribute('aria-label',sendLabel);
            send.title=sendTitle;
            more.title=oldTitle;
            more.setAttribute('aria-label',oldLabel||oldTitle);
        },
    };
}
