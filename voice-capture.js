// Record in the browser's native format, then let Web Audio resample it for
// SillyTavern. This keeps the same attachment format on Chromium and Safari.
const RATE = 16000;
const LIMIT = 60;
const HOLD_MS = 300;
const CANCEL_PX = 56;

async function voiceFile(W, chunks) {
    const Offline = W.OfflineAudioContext || W.webkitOfflineAudioContext;
    const bytes = await new W.Blob(chunks).arrayBuffer();
    const audio = await new Offline(1, 1, RATE).decodeAudioData(bytes);
    const length = Math.min(audio.length, RATE * LIMIT);
    if (audio.sampleRate !== RATE || !audio.numberOfChannels || !length) throw Error('无效的录音');
    const channels = Array.from({length:audio.numberOfChannels}, (_, i) => audio.getChannelData(i));
    const pcm = new DataView(new ArrayBuffer(44 + length * 2));
    const label = (offset, value) => {
        for (let i = 0; i < value.length; i++) pcm.setUint8(offset + i, value.charCodeAt(i));
    };
    label(0, 'RIFF');
    pcm.setUint32(4, 36 + length * 2, true);
    label(8, 'WAVEfmt ');
    pcm.setUint32(16, 16, true);
    pcm.setUint16(20, 1, true); // PCM
    pcm.setUint16(22, 1, true); // mono
    pcm.setUint32(24, RATE, true);
    pcm.setUint32(28, RATE * 2, true);
    pcm.setUint16(32, 2, true);
    pcm.setUint16(34, 16, true);
    label(36, 'data');
    pcm.setUint32(40, length * 2, true);
    for (let i = 0; i < length; i++) {
        let sample = 0;
        for (const channel of channels) sample += channel[i];
        sample = Math.max(-1, Math.min(1, sample / channels.length));
        pcm.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
    }
    return new W.File([pcm.buffer], 'voice-' + Date.now() + '.wav', {type:'audio/wav'});
}

export function createVoiceCapture({window:W, button, onState, onReady, onError, canStart}) {
    const D = W.document;
    const now = () => W.performance.now();
    const listeners = new W.AbortController();
    const listen = (target, event, fn) => target.addEventListener(event, fn, {signal:listeners.signal, capture:true});
    let active;
    let pointer;

    function report() {
        const s = active;
        onState({
            phase:s?.phase || 'idle', seconds:s?.seconds || 0, level:s?.level || 0,
            handsFree:!!s?.handsFree, cancelArmed:!!s?.cancelArmed,
        });
    }

    function releaseMic(s) {
        W.clearInterval(s.meter);
        W.clearTimeout(s.limit);
        s.context?.close().catch(() => {});
        s.context = null;
        s.stream?.getTracks().forEach(track => track.stop());
        s.stream = null;
    }

    function cancel() {
        const s = active;
        if (!s) return;
        active = null;
        pointer = null;
        W.clearTimeout(s.timeout);
        if (s.recorder) {
            s.recorder.ondataavailable = s.recorder.onerror = s.recorder.onstop = null;
            if (s.recorder.state !== 'inactive') {
                try { s.recorder.stop(); } catch { /* Stream already stopped. */ }
            }
        }
        releaseMic(s);
        report();
    }

    function fail(s, message) {
        if (active !== s) return;
        cancel();
        onError(message);
    }

    async function deliver(s) {
        if (active !== s) return;
        if (D.hidden || !button.isConnected) return cancel();
        const file = s.file;
        cancel();
        try { await onReady(file); } catch { onError('语音没能加入草稿，请重试。'); }
    }

    function finish() {
        const s = active;
        if (!s || s.phase === 'processing') return;
        if (s.cancelArmed) return cancel();
        if (s.phase !== 'recording') return fail(s, '录音还没开始，允许使用麦克风后请再试一次。');
        if (s.recorder.state !== 'recording') return fail(s, '录音中断，未发送。');
        if (now() - s.started < 240) return fail(s, '录音时间太短，请再试一次。');
        pointer = null;
        s.phase = 'processing';
        s.level = 0;
        try { s.recorder.stop(); } catch { return fail(s, '录音中断，未发送。'); }
        releaseMic(s);
        s.timeout = W.setTimeout(() => fail(s, '录音处理超时，未发送。'), 12000);
        report();
    }

    function meter(s) {
        let analyser, samples;
        try {
            s.context = new (W.AudioContext || W.webkitAudioContext)();
            analyser = s.context.createAnalyser();
            analyser.fftSize = 512;
            s.context.createMediaStreamSource(s.stream).connect(analyser);
            samples = new Uint8Array(analyser.fftSize);
            s.context.resume().catch(() => {});
        } catch { /* The timer still works without a live meter. */ }
        s.meter = W.setInterval(() => {
            s.seconds = Math.min(LIMIT, Math.floor((now() - s.started) / 1000));
            if (samples) {
                analyser.getByteTimeDomainData(samples);
                let peak = 0;
                for (const value of samples) peak = Math.max(peak, Math.abs(value - 128));
                s.level = Math.min(1, peak / 64);
            }
            report();
        }, 90);
    }

    async function start(handsFree) {
        if (active || listeners.signal.aborted || button.disabled || D.hidden || !canStart()) return;
        if (W.isSecureContext === false) return onError('浏览器不允许在当前地址录音。请用本机地址或加密网址打开酒馆。');
        if (!W.navigator.mediaDevices?.getUserMedia || !W.MediaRecorder || !(W.OfflineAudioContext || W.webkitOfflineAudioContext)) {
            return onError('当前浏览器无法录音，请换用新版浏览器。');
        }
        const s = active = {phase:'requesting', handsFree};
        s.timeout = W.setTimeout(() => fail(s, '等待麦克风授权超时，请重新按住说话。'), 30000);
        report();
        try {
            const stream = await W.navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1}}});
            // A permission prompt can outlive the chat, a cancelled press, or even this theme.
            if (s !== active) return stream.getTracks().forEach(track => track.stop());
            W.clearTimeout(s.timeout);
            s.stream = stream;
            if (D.hidden || !button.isConnected) return cancel();
            const interrupted = () => fail(s, '录音中断，未发送。');
            for (const track of stream.getAudioTracks()) track.addEventListener('ended', interrupted, {once:true});
            const recorder = s.recorder = new W.MediaRecorder(stream);
            const chunks = [];
            recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
            recorder.onerror = interrupted;
            recorder.onstop = async () => {
                if (s !== active) return;
                if (s.phase !== 'processing' || !chunks.length) return interrupted();
                try { s.file = await voiceFile(W, chunks); }
                catch { return fail(s, '这段录音无法读取，未发送。请重新录音。'); }
                if (s !== active) return;
                W.clearTimeout(s.timeout);
                return deliver(s);
            };
            recorder.start();
            s.started = now();
            s.phase = 'recording';
            s.limit = W.setTimeout(finish, LIMIT * 1000);
            meter(s);
            report();
        } catch (error) {
            const messages = {
                NotAllowedError:'没有麦克风权限，请在浏览器的网站设置中允许使用麦克风。',
                NotFoundError:'没有找到麦克风，请检查设备。',
                NotReadableError:'无法打开麦克风，请先关闭正在使用麦克风的应用。',
            };
            fail(s, messages[error.name] || '无法开始录音，请检查麦克风和浏览器权限。');
        }
    }

    // A card script calling click() must not be able to open an already
    // authorized microphone or submit a recording on the user's behalf.
    listen(button, 'pointerdown', e => {
        if (!e.isTrusted || e.button !== 0 || !e.isPrimary || pointer || active?.phase === 'processing') return;
        e.preventDefault();
        const finishing = !!active;
        if (active?.phase === 'requesting') return cancel();
        if (!active) void start(false);
        if (!active) return;
        pointer = {id:e.pointerId, y:e.clientY, time:now(), finishing};
        try { button.setPointerCapture(e.pointerId); } catch { /* Window handlers cover uncaptured pointers. */ }
    });
    listen(W, 'pointermove', e => {
        if (!e.isTrusted || !pointer || e.pointerId !== pointer.id) return;
        const armed = pointer.y - e.clientY >= CANCEL_PX;
        if (active.cancelArmed !== armed) {
            active.cancelArmed = armed;
            report();
        }
    });
    listen(W, 'pointerup', e => {
        if (!e.isTrusted || !pointer || e.pointerId !== pointer.id) return;
        const press = pointer;
        pointer = null;
        if (active.cancelArmed || press.y - e.clientY >= CANCEL_PX) return cancel();
        if (press.finishing || now() - press.time >= HOLD_MS) return finish();
        active.handsFree = true;
        report();
    });
    for (const event of ['pointercancel', 'lostpointercapture']) {
        listen(W, event, e => { if (pointer && e.pointerId === pointer.id) cancel(); });
    }
    listen(button, 'contextmenu', e => e.preventDefault());
    listen(button, 'keydown', e => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
    });
    listen(button, 'click', e => {
        e.preventDefault();
        e.stopPropagation();
        // Native keyboard / assistive activation has no pointer click count.
        if (!e.isTrusted || e.detail || e.pointerType || pointer) return;
        if (active?.phase === 'requesting') cancel();
        else if (active) void finish();
        else void start(true);
    });
    listen(W, 'keydown', e => {
        if (!active || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        cancel();
    });
    listen(W, 'blur', e => {
        if (e.target !== W) return;
        if (active?.phase === 'requesting') fail(active, '录音已取消。允许使用麦克风后请重新按住说话。');
        else cancel();
    });
    listen(W, 'pagehide', cancel);
    listen(D, 'visibilitychange', () => { if (D.hidden) cancel(); });

    return {
        cancel,
        get busy() { return !!active; },
        dispose() { listeners.abort(); cancel(); },
    };
}
