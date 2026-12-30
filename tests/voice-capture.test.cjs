const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setMaxListeners} = require('node:events');
const {File, Blob} = require('node:buffer');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {setImmediate: flush} = require('node:timers/promises');

const source = readFileSync(join(__dirname, '../voice-capture.js')).toString('base64');
const capture = import('data:text/javascript;base64,' + source);
async function setup({permission, decode, allowed = true, secure = true} = {}) {
    const {createVoiceCapture} = await capture;
    const win = new EventTarget(), button = new EventTarget(), track = new EventTarget();
    let time = 0, calls = 0, recorder, stops = 0, closed = 0;
    const files = [], errors = [], timers = new Map(), events = [];
    const timer = (fn, ms, repeat = false) => {
        const id = Symbol();
        timers.set(id, {fn, repeat, due:time + ms});
        return id;
    };
    const tick = ms => {
        time += ms;
        for (const [id, task] of timers) {
            if (task.due > time) continue;
            if (!task.repeat) timers.delete(id);
            task.fn();
        }
    };
    track.stop = () => stops++;
    const stream = {getTracks:()=>[track], getAudioTracks:()=>[track]};
    button.isConnected = true;
    Object.assign(win, {
        document:new EventTarget(), isSecureContext:secure, Blob, File,
        performance:{now:()=>time},
        AbortController:class extends AbortController {
            constructor(){ super(); setMaxListeners(0,this.signal); }
        },
        setTimeout:timer, setInterval:(fn, ms)=>timer(fn, ms, true),
        clearTimeout:id=>timers.delete(id), clearInterval:id=>timers.delete(id),
        navigator:{mediaDevices:{getUserMedia:async () => {
            calls++;
            await permission;
            return stream;
        }}},
        AudioContext:class {
            createAnalyser() { return {fftSize:512, getByteTimeDomainData:data=>data.fill(160)}; }
            createMediaStreamSource() { return {connect(){}}; }
            async resume(){}
            async close(){ closed++; }
        },
        OfflineAudioContext:class {
            constructor(channels,length,rate) { assert.equal(rate,16000); }
            async decodeAudioData() {
                if (decode) return decode();
                return {
                    sampleRate:16000, length:4, numberOfChannels:2,
                    getChannelData:i=>i?[1,-1,0,1]:[1,-1,1,-1],
                };
            }
        },
        MediaRecorder:class {
            constructor(){ recorder = this; this.state = 'inactive'; }
            start() { this.state = 'recording'; }
            stop() {
                this.state = 'inactive';
                queueMicrotask(() => {
                    this.ondataavailable?.({data:new Blob(['encoded'])});
                    this.onstop?.();
                });
            }
        },
    });
    const controller = createVoiceCapture({
        window:win, button, onState:v=>events.push(v), onReady:f=>files.push(f),
        onError:m=>errors.push(m), canStart:()=>allowed,
    });
    const emit = (target,type,props={}) => {
        const event = Object.assign(new Event(type,{cancelable:true}),props);
        Object.defineProperty(event,'isTrusted',{value:true});
        return target.dispatchEvent(event);
    };
    const pointer = (type,y=400,id=5) => emit(type==='pointerdown'?button:win,type,
        {pointerId:id,button:0,isPrimary:true,clientY:y});
    return {
        win, track, button, emit, pointer, tick, controller, files, errors, timers,
        down:()=>pointer('pointerdown'), up:()=>pointer('pointerup'),
        get last(){return events.at(-1);}, get recorder(){return recorder;},
        get calls(){return calls;}, get stops(){return stops;}, get closed(){return closed;},
    };
}

test('hold then release records once, meters, stops all tracks and creates a mono 16 kHz PCM attachment', async () => {
    const f = await setup();
    f.down();
    assert.equal(f.last.phase,'requesting');
    await flush();
    f.tick(1250);
    assert.equal(f.last.seconds,1);
    assert.equal(f.last.level,0.5);
    assert.equal(f.last.phase,'recording');
    f.up();
    f.emit(f.button,'click',{detail:1});
    assert.equal(f.last.phase,'processing');
    assert.equal(f.stops,1);
    await flush();
    assert.equal(f.closed,1);
    assert.equal(f.files.length,1);
    assert.equal(f.calls,1);
    assert.equal(f.timers.size,0);
    assert.equal(f.controller.busy,false);
    const [file] = f.files;
    assert.equal(file.type,'audio/wav');
    assert.match(file.name,/\.wav$/);
    const buf = Buffer.from(await file.arrayBuffer());
    assert.equal(buf.toString('ascii',0,4),'RIFF');
    assert.equal(buf.readUInt32LE(4),buf.length-8);
    assert.equal(buf.toString('ascii',8,16),'WAVEfmt ');
    assert.equal(buf.readUInt16LE(22),1);
    assert.equal(buf.readUInt32LE(24),16000);
    assert.equal(buf.readUInt16LE(34),16);
    assert.equal(buf.readUInt32LE(40),8);
    assert.deepEqual([44,46,48,50].map(i=>buf.readInt16LE(i)),[32767,-32768,16384,0]);
});

test('tap starts hands-free recording, second tap or keyboard click prepares a draft', async () => {
    for (const keyboard of [false,true]) {
        const f = await setup();
        const tap = () => {
            if (!keyboard) { f.down(); f.tick(60); f.up(); }
            f.emit(f.button,'click',{detail:keyboard?0:1});
        };
        tap();
        await flush();
        assert.equal(f.last.handsFree,true);
        assert.equal(f.files.length,0);
        f.tick(1100);
        tap();
        await flush();
        assert.equal(f.calls,1);
        assert.equal(f.files.length,1);
    }
});

test('slide up arms cancellation, ignoring unrelated pointers and browser click', async () => {
    const f = await setup();
    f.down(); await flush();
    f.tick(720);
    f.pointer('pointermove',300);
    assert.ok(f.last.cancelArmed);
    f.pointer('pointerup',400,8);
    assert.equal(f.stops,0);
    f.pointer('pointerup',300);
    f.emit(f.button,'click',{detail:1});
    await flush();
    assert.equal(f.last.phase,'idle');
    assert.equal(f.stops,1);
    assert.equal(f.files.length,0);
});

test('pending permission cannot restart a cancelled or released hold',async()=>{
    for (const release of [false,true]) {
        let allow;
        const f = await setup({permission:new Promise(r=>{ allow=r; })});
        f.down(); f.tick(650);
        if (release) f.up();
        else f.controller.dispose();
        allow(); await flush();
        assert.equal(f.stops,1);
        assert.equal(f.recorder,undefined);
        assert.equal(f.files.length,0);
        assert.equal(f.controller.busy,false);
    }
});

test('interruption, hidden page, lost pointer, Escape and disposal never submit', async () => {
    for (const interrupt of [
        f=>f.pointer('pointercancel'), f=>f.pointer('lostpointercapture'),
        f=>f.emit(f.win,'blur'), f=>f.emit(f.win,'pagehide'),
        f=>{f.win.document.hidden=true;f.emit(f.win.document,'visibilitychange');},
        f=>f.emit(f.win,'keydown',{key:'Escape'}),
        f=>f.emit(f.track,'ended'), f=>f.recorder.stop(), f=>f.recorder.onerror(),
        f=>f.controller.dispose(),
    ]) {
        const f = await setup();
        f.down(); await flush();
        f.tick(1500);interrupt(f);f.up();await flush();
        assert.equal(f.files.length,0);
        assert.equal(f.stops,1);
        assert.equal(f.controller.busy,false);
        assert.equal(f.timers.size,0);
        f.controller.dispose();
        f.down();
        assert.equal(f.calls,1);
    }
});

test('sixty-second cap stops the microphone and delivers a single draft', async () => {
    const f = await setup();
    f.down(); await flush(); f.tick(60000); await flush();
    assert.equal(f.last.phase,'idle');
    assert.equal(f.stops,1);
    f.up();
    f.emit(f.button,'click',{detail:1});
    assert.equal(f.files.length,1);
    assert.equal(f.controller.busy,false);
});

test('capture prechecks and denied permission fail without recording',async()=>{
    for (const args of [{allowed:false},{secure:false}]) {
        const f=await setup(args);
        f.down();assert.equal(f.calls,0);
        assert.equal(f.controller.busy,false);
    }
    const f=await setup();
    f.win.navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('blocked','NotAllowedError');};
    f.down();await flush();
    assert.match(f.errors[0],/权限/);
    assert.equal(f.controller.busy,false);
});

test('cancel during conversion suppresses late results, unreadable audio reports an error',async()=>{
    let done;
    const f=await setup({decode:()=>new Promise(r=>{done=r;})});
    f.down();await flush();f.tick(900);f.up();await flush();
    f.controller.cancel();
    done({sampleRate:16000,length:1,numberOfChannels:1,getChannelData:()=>[0]});
    await flush();
    assert.equal(f.files.length,0);
    assert.equal(f.errors.length,0);
    const bad=await setup({decode:()=>{throw Error('invalid');}});
    bad.down();await flush();bad.tick(900);bad.up();await flush();
    assert.equal(bad.files.length,0);
    assert.match(bad.errors[0],/无法读取/);
});

test('scripted activation and release cannot open the mic or send an existing recording', async () => {
    const f = await setup();
    f.button.dispatchEvent(new Event('click'));
    f.button.dispatchEvent(Object.assign(new Event('pointerdown'),{button:0,isPrimary:true,pointerId:5}));
    assert.equal(f.calls,0);
    f.down();await flush();f.tick(800);
    f.win.dispatchEvent(Object.assign(new Event('pointerup'),{pointerId:5,clientY:400}));
    f.button.dispatchEvent(new Event('click'));
    await flush();
    assert.equal(f.stops,0);
    assert.equal(f.files.length,0);
    f.controller.cancel();
});

test('focus loss and timeout while waiting for permission both release any late stream',async()=>{
    for (const interrupt of [f=>f.emit(f.win,'blur'),f=>f.tick(30000)]) {
        let allow;
        const f = await setup({permission:new Promise(r=>{allow=r;})});
        f.down();f.up();interrupt(f);
        assert.equal(f.controller.busy,false);
        allow();await flush();
        assert.equal(f.stops,1);
        assert.equal(f.files.length,0);
        assert.equal(f.recorder,undefined);
        assert.equal(f.timers.size,0);
    }
});
