// Reflect a successful save without changing the current chat, preset, or active reply sets.
import { DOMPurify } from '/lib.js';
import { getOneCharacter, getRequestHeaders, printCharactersDebounced } from '/script.js';
import { updateWorldInfoList, worldInfoCache } from '/scripts/world-info.js';

async function refreshCard(avatar, characters) {
    if (characters.some(c => c.avatar === avatar)) {
        await getOneCharacter(avatar);
    } else {
        const res = await fetch('/api/characters/get', {
            method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({avatar_url: avatar}),
        });
        if (!res.ok) return false;
        const card = await res.json();
        if (card.avatar !== avatar) return false;
        card.name = DOMPurify.sanitize(card.name);
        if (!characters.some(c => c.avatar === avatar)) characters.push(card);
    }
    printCharactersDebounced();
    return true;
}

async function refreshReplies(value) {
    // Importing the module starts the extension. Leave it untouched if disabled.
    if (!globalThis.quickReplyApi?.settingsUi) return false;
    const { QuickReplySet } = await import('/scripts/extensions/quick-reply/src/QuickReplySet.js');
    const { QuickReply } = await import('/scripts/extensions/quick-reply/src/QuickReply.js');
    const current = QuickReplySet.get(value.name);
    const model = QuickReplySet.from(structuredClone(value));
    const entries = value.qrList.map(q => QuickReply.from(structuredClone(q)));
    const set = current ?? model;
    if (current) {
        for (const field of ['disableSend','placeBeforeInput','injectInput','color','onlyBorderColor','idIndex']) set[field] = model[field];
        set.settingsDom = null;
    } else QuickReplySet.list.push(set);
    set.qrList = entries;
    set.init();
    set.rerender();
    globalThis.quickReplyApi.settingsUi.rerender();
    return true;
}

function refreshPreset(manager, name, value) {
    if (!manager?.getPresetList) return false;
    const {presets, preset_names: names} = manager.getPresetList();
    const keyed = Array.isArray(names);
    const index = keyed ? names.indexOf(name) : (Object.hasOwn(names, name) ? names[name] : -1);
    if (index >= 0) presets[index] = value;
    else {
        // PresetManager.updateList also activates the preset, so only update its inventory.
        const i = presets.push(value) - 1;
        if (keyed) names[i] = name;
        else names[name] = i;
        manager.select?.append(new Option(name, keyed ? name : String(i)));
    }
    return true;
}

export async function refreshImport(out) {
    const ctx = SillyTavern.getContext();
    switch (out.kind) {
        case 'world':
            worldInfoCache.delete(out.name);
            await updateWorldInfoList();
            return true;
        case 'card':
            return refreshCard(out.name + '.png', ctx.characters);
        case 'quick':
            return refreshReplies(out.value);
        case 'regex':
            if (out.avatar) await getOneCharacter(out.avatar);
            else ctx.extensionSettings.regex = out.scripts;
            // The native regex panel rebuilds its list on chat changes.
            return false;
        case 'theme':
            return false;
        default:
            return refreshPreset(ctx.getPresetManager?.(out.kind === 'textgen' ? 'textgenerationwebui' : out.kind), out.name, out.value);
    }
}
