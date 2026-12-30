// Convert a public plaza worldbook into a standalone SillyTavern world file.
// No global scan budget or recursion settings should change on import.
const integer = (value, fallback) => Number.isSafeInteger(value) ? value : fallback;
const keys = value => Array.isArray(value) ? value.filter(key => typeof key === 'string') : [];
const validId = value => Number.isSafeInteger(value) && value >= 0;

export function toTavernWorld(work) {
    if (work?.kind !== 'worldbook' || !Array.isArray(work.entries) || !work.entries.length) {
        throw new Error('这本世界书没有可下载的条目。');
    }
    // Reserve real IDs first so a missing or duplicated ID cannot overwrite another entry.
    const reserved = new Set(work.entries.map(entry => entry?.uid).filter(validId));
    const entries = {};
    let next = 0;
    for (const [index, item] of work.entries.entries()) {
        if (typeof item?.content !== 'string') {
            throw new Error(`世界书第 ${index + 1} 条缺少正文，无法完整转换。`);
        }
        let uid = item.uid;
        if (!validId(uid) || Object.hasOwn(entries, uid)) {
            while (reserved.has(next)) next++;
            uid = next++;
        }
        const key = keys(item.primaryKeys), keysecondary = keys(item.secondaryKeys);
        // Read only known data fields. Never merge arbitrary extra fields into the host.
        const saved = item.extraFields?._stBackup ?? {};
        entries[uid] = {
            uid, key, keysecondary,
            comment: typeof item.name === 'string' ? item.name : '',
            content: item.content,
            disable: item.enabled === false,
            constant: item.type == null ? !key.length : item.type === 0,
            vectorized: false,
            selective: typeof saved.selective === 'boolean' ? saved.selective : !!keysecondary.length,
            selectiveLogic: integer(item.selectiveLogic, 0),
            // Plaza depth placement (2) corresponds to ST's atDepth (4).
            position: item.position === 2 ? 4 : integer(item.position, 0),
            depth: integer(item.depth, 4),
            role: integer(item.role, 0),
            order: integer(item.priority, 100),
            displayIndex: integer(item.sortOrder, index),
            probability: Math.max(0, Math.min(100, integer(item.probability, 100))),
            useProbability: true,
            preventRecursion: item.preventRecursion === true,
            excludeRecursion: item.excludeRecursion === true,
            scanDepth: integer(item.scanDepth, integer(saved.scanDepth, integer(work.scanDepth, null))),
            sticky: integer(saved.sticky, null),
            cooldown: integer(saved.cooldown, null),
            delay: integer(saved.delay, null),
            group: typeof saved.group === 'string' ? saved.group : '',
            groupWeight: integer(saved.groupWeight, 100),
        };
    }
    return { entries };
}
