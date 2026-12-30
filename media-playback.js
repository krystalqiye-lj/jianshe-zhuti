// Only enhance Tavern's own attachment nodes. Do not parse the story or re-create its players.
export function installMediaPlayback({ window: W }) {
    const chat = W.document.getElementById('chat');
    if (!chat) return () => {};
    const mounted = new Map();
    const userMedia = ':scope > .mes[is_user="true"]:not(.smallSysMes) > .mes_block > .mes_media_wrapper';
    const selector = `${userMedia} > .mes_audio_container.audio-player > audio.mes_audio, ${userMedia} > .mes_img_container > img.mes_img`;

    function mount(media) {
        const box = media.parentElement;
        const undo = [];
        function on(element, name, handler) {
            element.addEventListener(name, handler);
            undo.push(() => element.removeEventListener(name, handler));
        }
        function attribute(element, key, initial) {
            const before = element.getAttribute(key);
            const set = value => element.setAttribute(key, value);
            undo.push(() => before === null ? element.removeAttribute(key) : set(before));
            if (initial !== undefined) set(initial);
            return set;
        }
        function label(button) {
            const aria = attribute(button, 'aria-label');
            const title = attribute(button, 'title');
            return text => { aria(text); title(text); };
        }

        if (media.tagName === 'IMG') {
            box.classList.add('lj-sent-photo');
            undo.push(() => box.classList.remove('lj-sent-photo'));
            attribute(media, 'tabindex', '0');
            attribute(media, 'role', 'button');
            attribute(media, 'aria-label', '查看大图');
            on(media, 'keydown', event => {
                if (!['Enter', ' '].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) media.click();
            });
        } else {
            const play = box.querySelector('.audio-player-play-pause');
            const volume = box.querySelector('.audio-player-volume');
            const progress = box.querySelector('.audio-player-progress');
            const time = box.querySelector('.audio-player-time');
            if (!play || !volume || !progress || !time) return;

            box.classList.add('lj-sent-voice');
            undo.push(() => box.classList.remove('lj-sent-voice'));
            const setPlay = label(play);
            const setVolume = label(volume);
            const duration = attribute(time, 'data-lj-duration');
            if (media.title) attribute(box, 'title', media.title);
            attribute(progress, 'tabindex', '0');
            attribute(progress, 'role', 'slider');
            attribute(progress, 'aria-label', '语音播放进度');
            const max = attribute(progress, 'aria-valuemax');
            const value = attribute(progress, 'aria-valuenow');
            const description = attribute(progress, 'aria-valuetext');
            function updateButtons() {
                setPlay(media.paused || media.ended ? '播放语音' : '暂停语音');
                setVolume(media.muted ? '取消这条语音的静音' : '静音这条语音');
            }
            function updateProgress() {
                const seconds = Number.isFinite(media.duration) ? Math.ceil(media.duration) : 0;
                const current = Math.floor(media.currentTime);
                max(seconds);
                value(Math.min(current, seconds));
                description(`已播放 ${current} 秒，共 ${seconds} 秒`);
                duration(media.error ? '无法播放' : seconds ? `${seconds}″` : '…');
            }
            // Reuse native playback, timeline, local mute and attachment deletion.
            for (const type of ['play', 'pause', 'ended', 'volumechange']) on(media, type, updateButtons);
            for (const type of ['loadedmetadata', 'durationchange', 'timeupdate', 'error']) on(media, type, updateProgress);
            on(time, 'click', () => play.click());
            on(progress, 'keydown', event => {
                const length = media.duration;
                if (!Number.isFinite(length) || !length) return;
                const seek = { Home: 0, End: length, ArrowLeft: media.currentTime - 1, ArrowRight: media.currentTime + 1 };
                if (!Object.prototype.hasOwnProperty.call(seek, event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                media.currentTime = Math.max(0, Math.min(length, seek[event.key]));
            });
            updateButtons();
            updateProgress();
        }
        const remove = box.querySelector('.mes_media_delete');
        if (remove) label(remove)(media.tagName === 'IMG' ? '删除这张图片' : '删除这条语音');
        mounted.set(media, () => { for (const restore of undo) restore(); });
    }

    function sync() {
        const current = new Set(chat.querySelectorAll(selector));
        for (const [media, unmount] of mounted) {
            if (current.has(media)) continue;
            unmount();
            mounted.delete(media);
        }
        for (const media of current) if (!mounted.has(media)) mount(media);
    }

    const observer = new W.MutationObserver(records => {
        // Skip streamed message text and the native player's clock updates.
        if (records.some(({ target }) => target === chat || target.matches?.('.mes,.mes_block,.mes_media_wrapper,.mes_audio_container,.mes_img_container'))) sync();
    });
    observer.observe(chat, { childList: true, subtree: true, attributes: true, attributeFilter: ['is_user'] });
    sync();
    return () => {
        observer.disconnect();
        for (const unmount of mounted.values()) unmount();
        mounted.clear();
    };
}
