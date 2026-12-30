const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const source = readFileSync(join(__dirname, '../media-playback.js'), 'utf8');
const api = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const voice = `<div class="mes_audio_container audio-player">
    <audio class="mes_audio" hidden></audio>
    <div class="audio-player-header"><div class="audio-player-title">recording.wav</div><div class="mes_media_delete"></div></div>
    <div class="audio-player-controls">
        <button class="audio-player-play-pause" title="Play"></button>
        <div class="audio-player-time"><span class="audio-player-total-time">0:00</span></div>
        <div class="audio-player-progress"><div class="audio-player-progress-bar"></div></div>
        <div class="audio-player-volume-control"><button class="audio-player-volume" title="Mute"></button></div>
    </div>
</div>`;
const picture = '<div class="mes_img_container"><img class="mes_img" title="旅行"></div>';
const wrapper = media => '<div class="mes_media_wrapper">' + media + '</div>';
const row = (user, attachments, text = '') => `<div class="mes" is_user="${user}"><div class="mes_block">
    <div class="mes_text">${text}</div>${wrapper(attachments)}
</div></div>`;

async function setup(rows) {
    const { window } = new JSDOM('<body class="lj-active lj-chat"><div id="chat">' + rows + '</div></body>');
    const chat = window.document.querySelector('#chat');
    const { installMediaPlayback } = await api;
    const before = chat.innerHTML;
    const cleanup = installMediaPlayback({ window });
    const key = (el, key) => el.dispatchEvent(new window.KeyboardEvent('keydown',{ key, bubbles:true, cancelable:true }));
    return { window, chat, get:selector=>chat.querySelector(selector), cleanup, before, key };
}

test('only native user attachments are enhanced, with no changes to character HTML', async () => {
    const f = await setup(row(false,voice+picture,wrapper(voice)) + row(true,voice+picture,wrapper(picture)));
    assert.equal(f.chat.querySelectorAll('.lj-sent-photo').length,1);
    assert.equal(f.chat.querySelectorAll('.lj-sent-voice').length,1);
    assert.equal(f.chat.querySelector('[is_user=false] [aria-label], .mes_text [aria-label]'),null);
    assert.equal(f.chat.querySelectorAll('audio').length,3);
    const img = f.get('.lj-sent-photo img');
    let clicks = 0;
    f.chat.addEventListener('click', event=>{ if(event.target===img) clicks++; });
    f.key(img,'Enter');
    f.key(img,' ');
    assert.equal(clicks,2);
    assert.equal(img.title,'旅行');
    f.cleanup();
    f.key(img,'Enter');
    assert.equal(clicks,2);
    assert.equal(f.chat.innerHTML,f.before);
});

test('duration, play, mute and seeking reuse the original audio and its controls', async () => {
    const f = await setup(row(true,voice));
    const audio = f.get('audio'), play = f.get('button'), time = f.get('.audio-player-time');
    const progress = f.get('[role=slider]');
    let clicks = 0;
    play.addEventListener('click',()=>clicks++);
    time.click();
    assert.equal(clicks,1);
    Object.defineProperty(audio,'duration',{value:7.3});
    Object.defineProperty(audio,'paused',{value:false});
    audio.muted = true;
    for(const name of ['loadedmetadata','play','volumechange']) audio.dispatchEvent(new f.window.Event(name));
    assert.equal(time.dataset.ljDuration,'8″');
    assert.equal(play.getAttribute('aria-label'),'暂停语音');
    assert.equal(f.get('.audio-player-volume').title,'取消这条语音的静音');
    f.key(progress,'ArrowRight');
    assert.equal(audio.currentTime,1);
    f.key(progress,'End');
    assert.equal(audio.currentTime,7.3);
    assert.equal(audio.muted,true);
    assert.ok(f.get('.mes_media_delete'));
    f.cleanup();
    assert.equal(audio.muted,true);
    assert.equal(audio.currentTime,7.3);
    time.click();
    assert.equal(clicks,1);
    assert.equal(f.chat.innerHTML,f.before);
});

test('new rows, replaced galleries and changed authors mount and release controls', async () => {
    const f = await setup('');
    f.chat.innerHTML = row(true,picture);
    await Promise.resolve();
    const old = f.get('.lj-sent-photo img');
    assert.ok(old);
    f.get('.mes_media_wrapper').innerHTML = voice;
    await Promise.resolve();
    assert.ok(f.get('.lj-sent-voice'));
    assert.equal(old.hasAttribute('role'),false);
    f.get('.mes').setAttribute('is_user','false');
    await Promise.resolve();
    assert.equal(f.get('.lj-sent-voice'),null);
    f.cleanup();
    f.chat.innerHTML = row(true,picture);
    await Promise.resolve();
    assert.equal(f.get('.lj-sent-photo'),null);
});
