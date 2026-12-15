#!/usr/bin/env node
'use strict';
// Offline, read-only inventory of ONE profile. No network, writes or chat switches.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const MAX = 96 * 1024 * 1024;
const usage = '用法：node termux-scan.cjs [--root 酒馆目录] [--user 账户目录名]，或 node termux-scan.cjs --profile 用户目录。加 --protect 只输出可供主题读取的保护清单。';
class Notice extends Error {}
function need(ok, msg = '数据格式无法核实。') { if (!ok) throw new Notice(msg); }
function object(x) { need(x && typeof x === 'object' && !Array.isArray(x)); return x; }
function json(buf) { return object(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(buf))); }
function display(s) { return s.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '�'); }
function stat(p) { return fs.lstatSync(p,{throwIfNoEntry:false,bigint:true}); }
function directory(p) {
    const result = path.resolve(p);
    let part = path.parse(result).root;
    for (const item of result.slice(part.length).split(path.sep)) {
        part = path.join(part,item);
        need(stat(part)?.isDirectory(), '指定的用户目录不存在、包含链接或无法访问。');
    }
    return result;
}
function locate(argv) {
    const opts = {};
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i], val = argv[i+1];
        need(['--user','--profile','--root'].includes(key) && val && !val.startsWith('--') && !(key in opts),usage);
        opts[key] = val;
    }
    if (opts['--profile']) {
        need(Object.keys(opts).length === 1,usage);
        return directory(opts['--profile']);
    }
    const root = opts['--root'] || (stat(path.resolve('data')) ? process.cwd() : path.join(os.homedir(),'SillyTavern'));
    const data = directory(path.join(root,'data'));
    const user = opts['--user'];
    if (user) {
        need(!/[\/\\\x00-\x1f]/.test(user) && user !== '.' && user !== '..', usage);
        return directory(path.join(data,user));
    }
    const options = [];
    for (const item of fs.readdirSync(data,{withFileTypes:true})) {
        need(!item.isSymbolicLink(),'账户目录包含链接，请用 --profile 指定真实用户目录。');
        if (!item.isDirectory()) continue;
        const p = path.join(data,item.name);
        if (stat(path.join(p,'settings.json')) || stat(path.join(p,'worlds'))) options.push(p);
    }
    need(options.length,'未找到酒馆账户。请指定 --root 酒馆目录或 --profile 用户目录。');
    need(options.length === 1,'有多个账户。请加 --user 账户目录名，或用 --profile 指定要检查的用户目录。');
    return directory(options[0]);
}

// PNG tEXt uses CRC-32. Node versions before 20.15 lack zlib.crc32.
const table = Uint32Array.from({length:256},(_,v)=>{
    for (let i=0;i<8;i++) v = (v>>>1)^((v&1) ? 0xedb88320 : 0);
    return v;
});
function crc(buf) {
    let v = -1;
    for (const byte of buf) v = table[(v ^ byte)&255] ^ (v>>>8);
    return (~v) >>> 0;
}
function png(data) {
    need(data.subarray(0,8).toString('hex') === '89504e470d0a1a0a');
    const texts = new Map();
    let at = 8, ended = false;
    while (at + 12 <= data.length) {
        const size = data.readUInt32BE(at), type = data.toString('latin1',at+4,at+8), end = at+8+size;
        need(end+4 <= data.length);
        if (type === 'tEXt') {
            const block = data.subarray(at+8,end), zero = block.indexOf(0);
            need(zero > 0);
            const key = block.toString('latin1',0,zero).toLowerCase();
            if (key === 'ccv3' || key === 'chara') {
                need(crc(data.subarray(at+4,end)) === data.readUInt32BE(end) && !texts.has(key));
                texts.set(key,block.subarray(zero+1));
            }
        }
        if (type === 'IEND') { ended = size === 0; break; }
        at = end+4;
    }
    const text = texts.get('ccv3') ?? texts.get('chara');
    need(ended && text);
    const encoded = text.toString('latin1').replace(/\s/g,'');
    need(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded));
    const decoded = Buffer.from(encoded,'base64');
    need(decoded.toString('base64').replace(/=+$/,'') === encoded.replace(/=+$/,''));
    return json(decoded);
}

function stamp(s) { return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/'); }
function reader(profile) {
    const watched = new Map(), errors = new Map();
    const mark = label => errors.set(label,(errors.get(label)||0)+1);
    function track(p,isDir) {
        const s = stat(p);
        need(isDir ? s?.isDirectory() : s?.isFile() && s.nlink === 1n);
        const fingerprint = stamp(s);
        if (watched.has(p)) need(watched.get(p) === fingerprint);
        watched.set(p,fingerprint);
        return s;
    }
    function read(p, header = false) {
        const expected = track(p,false);
        const fd = fs.openSync(p,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
            need(stamp(fs.fstatSync(fd,{bigint:true})) === stamp(expected));
            if (!header) {
                need(expected.size <= BigInt(MAX));
                return fs.readFileSync(fd);
            }
            // Stop at the first LF. Do not parse any message in the transcript.
            const parts = [];
            let total = 0;
            while (total < MAX) {
                const chunk = Buffer.allocUnsafe(16384);
                const n = fs.readSync(fd,chunk,0,chunk.length,null);
                const lf = chunk.subarray(0,n).indexOf(10);
                parts.push(chunk.subarray(0,lf<0 ? n : lf));
                if (lf>=0 || !n) return Buffer.concat(parts);
                total += n;
            }
            throw new Notice('存档头太大。');
        } finally { fs.closeSync(fd); }
    }
    function each(base, re, label, callback, recursive=false) {
        const start = path.join(profile,base);
        function visit(folder) {
            track(folder,true);
            for (const item of fs.readdirSync(folder,{withFileTypes:true})) {
                try {
                    const p = path.join(folder,item.name);
                    need(item.isFile() || item.isDirectory());
                    if (item.isDirectory()) { if (recursive) visit(p); continue; }
                    if (re.test(item.name)) callback(p,item.name,path.relative(start,p));
                } catch { mark(label); }
            }
        }
        try { visit(start); } catch { mark(label); }
    }
    function verify() {
        for (const [p,s] of watched) {
            try { need(stamp(stat(p)) === s); }
            catch { mark('核查期间有数据变化，请暂停编辑后重新检查'); break; }
        }
    }
    track(profile,true);
    return {errors,mark,each,read,verify};
}

async function inspect(profile,scanInventory,protect) {
    const io = reader(profile), files = new Map(), characters = [], groups = [], all = [];
    const archives = new Map(), groupIds = new Set(), avatarSet = new Set();
    let solo = 0, orphan = 0, group = 0, unlisted = 0, legacy = 0;
    const settings = json(io.read(path.join(profile,'settings.json')));
    const info = {globalSelect:[],charLore:[]};
    function addGlobal(xs) {
        if (xs == null) return;
        need(typeof xs === 'string' || Array.isArray(xs));
        for (const x of typeof xs === 'string' ? [xs] : xs) { need(typeof x === 'string'); info.globalSelect.push(x); }
    }
    need('world_info_settings' in settings || 'world_info' in settings || 'selected_world_info' in settings);
    for (const section of [settings,object(settings.world_info_settings ?? {})]) {
        addGlobal(section.selected_world_info);
        const wi = section.world_info;
        if (wi == null || Array.isArray(wi) || typeof wi === 'string') addGlobal(wi);
        else {
            addGlobal(object(wi).globalSelect);
            if (wi.charLore != null) {
                need(typeof wi.charLore === 'object');
                for (const entry of Object.values(wi.charLore)) info.charLore.push(entry);
            }
        }
    }
    const worlds = {world_names:[], world_info:info, selected_world_info:info.globalSelect};
    const context = {characters, groups, powerUserSettings:object(settings.power_user),
        extensionSettings:object(settings.extension_settings), chatMetadata:{}};
    io.each('worlds',/\.json$/i,'世界书目录或文件异常',(p,file)=>{
        const name = file.slice(0,-5);
        need(!files.has(name));
        files.set(name,p); worlds.world_names.push(name);
    });
    io.each('characters',/\.(png|json)$/i,'角色目录或角色卡异常',(p,file)=>{
        const avatar = file.replace(/\.[^.]+$/,'.png'), bytes = io.read(p);
        const c = /\.png$/i.test(file) ? png(bytes) : json(bytes);
        const data = 'data' in c ? object(c.data) : c;
        const name = data.name || c.name;
        need(typeof name === 'string' && name.trim() && !avatarSet.has(avatar));
        avatarSet.add(avatar);
        characters.push({avatar,name,world:c.world,data:{extensions:data.extensions,
            character_book:data.character_book ? {name:object(data.character_book).name} : undefined}});
    });
    io.each('groups',/\.json$/i,'群组目录或群组资料异常',(p,file)=>{
        const g = json(io.read(p));
        const ids = g.chats ?? Object.keys(g.past_metadata || {});
        need(Array.isArray(ids));
        for (const id of ids) groupIds.add(String(id));
        if (g.chat_id != null) groupIds.add(String(g.chat_id));
        groups.push({...g, id:g.id ?? file.slice(0,-5), chats:ids, members:g.members ?? []});
    });
    // Branch snapshots can make individual headers large. Cache only the last header,
    // even if there are thousands of archives. Never expose a path or parsing errors.
    let lastPath, lastMeta;
    function header(p,label) {
        if (p !== lastPath) {
            lastPath = p;
            lastMeta = {};
            try {
                const first = json(io.read(p,true));
                if ('chat_metadata' in first) lastMeta = object(first.chat_metadata);
                else {
                    need(['mes','name','character_name','user_name'].some(k=>k in first));
                    legacy++;
                }
            } catch { io.mark(label); }
        }
        return lastMeta;
    }
    io.each('chats',/\.jsonl$/i,'单聊目录或存档头异常',(p,file,relative)=>{
        const segments = relative.split(path.sep);
        const avatar = segments.length > 1 ? segments[0] + '.png' : null;
        const record = {file_id:'s'+(++solo), avatar,
            get chat_metadata(){ return header(p,'单聊目录或存档头异常'); }};
        if (!avatarSet.has(avatar)) orphan++;
        all.push(record);
        if (!archives.has(avatar)) archives.set(avatar,[]);
        archives.get(avatar).push(record);
    },true);
    io.each('group chats',/\.jsonl$/i,'群聊目录或存档头异常',(p,file,relative)=>{
        // Nested archives get distinct IDs even if two basenames coincide.
        const id = file.slice(0,-6);
        group++;
        if (file !== relative || !groupIds.has(id)) unlisted++;
        all.push({file_id:file === relative ? id : 'nested:'+group+':'+id, group:'disk',
            get chat_metadata(){ return header(p,'群聊目录或存档头异常'); }});
    },true);
    // These names are an adapter for the shared inventory, never HTTP requests.
    async function post(route,arg) {
        switch(route) {
        case '/api/worldinfo/list': return worlds.world_names.map(file_id=>({file_id}));
        case '/api/worldinfo/get': return json(io.read(files.get(arg.name)));
        case '/api/characters/all': return characters;
        case '/api/groups/all': return groups;
        case '/api/chats/recent': return all;
        case '/api/characters/chats': return archives.get(arg.avatar_url) || [];
        default: throw new Notice('无法提供相应存档。');
        }
    }
    const report = await scanInventory({context,worlds,post});
    io.verify();
    if (!report.complete) io.mark('绑定格式异常或有登记存档未能核实');
    if (legacy) io.mark('有旧式存档没有独立绑定信息');
    if (report.counts.chats !== solo || report.counts.groupChats !== group || report.counts.worlds !== files.size)
        io.mark('登记数量与实际文件不一致');
    const complete = !io.errors.size;
    if (protect) {
        need(complete,'核查不完整，未生成保护清单。'+[...io.errors.keys()].join('、')+'。');
        const expected = new Set(files.keys());
        const books = report.rows.map(({name,signature,eligible})=>{
            // scanInventory signs the unmodified book with worldSignature.
            need(expected.delete(name) && typeof eligible === 'boolean' &&
                typeof signature === 'string' && /^\d+\.\d+\.\d+$/.test(signature),'世界书校验失败。');
            return {name,signature,keep:!eligible};
        });
        need(!expected.size,'部分世界书未核对。');
        return {complete,text:JSON.stringify({format:'js-world-protect-1',books})};
    }
    const lines = ['世界书核查 · 只读，未更改任何数据',
        '角色 '+characters.length+' 张，世界书 '+files.size+' 本，面具 '+report.counts.personas+' 个',
        '单聊 '+solo+' 份（无对应角色 '+orphan+'），群聊 '+group+' 份（未登记 '+unlisted+'）'];
    if (!complete) {
        lines.push('检查不完整，暂时全部保留。');
        for (const [why,n] of io.errors) lines.push('  '+why+' × '+n);
    }
    const labels = {primary:'角色主书',extra:'角色附加书',global:'全局',persona:'面具',story:'开场故事',chat:'单聊',group:'群聊'};
    const statuses = {historical:'有旧角色线索，需核实',unknown:'未找到绑定，需核实来源',protected:'其他关联线索，保留',incomplete:'未查全，保留',linked:'有绑定，保留'};
    for (const [key,title] of Object.entries(statuses)) {
        const rows = report.rows.filter(b=>(!complete && b.status !== 'linked' ? 'incomplete' : b.status) === key);
        if (!rows.length) continue;
        lines.push('\n'+title+'（'+rows.length+' 本）');
        for (const b of rows) {
            const reason = [...new Set(b.refs.map(r=>labels[r.type] || '其他'))].join('、');
            lines.push('  《'+display(b.name)+'》 '+(b.entries == null ? '条目未核实' : b.entries+' 条')+(reason ? ' · '+reason : ''));
        }
    }
    lines.push('\n只核对本账户已保存的原生绑定、开场故事及部分扩展。脚本动态调用无法核实。未绑定的书也可能是独立导入，不能直接认作已删角色的遗留书。');
    return {complete,text:lines.join('\n')};
}
// Bundled read-only inventory.
// The equality token is for detecting edits only, never a substitute for verifying backups.
function worldSignature(data) {
    const text = JSON.stringify(data);
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < text.length; ++i) {
        a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
        b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995) ^ (b >>> 15);
    }
    return [text.length, a >>> 0, b >>> 0].join('.');
}

// Build an inventory from native account APIs. Does not activate chats or change settings.
async function scanInventory({context, worlds, post, focusBooks = null, progress = () => {}}) {
    const issues = new Set(), limitations = new Set([
        '酒馆只能列出当前账户接口可见的存档。已删角色留下的独立聊天目录、未登记的群聊文件可能查不到。',
        '脚本动态调用和未公开的扩展绑定无法全部核实。未找到绑定也可能是独立导入的书，不能据此认定它属于已删角色。',
    ]);
    const counts = {characters:0, worlds:0, personas:0, chats:0, groupChats:0, groups:0};
    const byName = new Map(), byId = new Map(), cards = new Map(), groupMap = new Map();
    const valid = v => { if (!v) throw Error('无法识别的数据格式'); };
    const object = d => d && typeof d === 'object' && !Array.isArray(d);
    const list = d => { valid(Array.isArray(d)); return d; };
    const values = d => object(d) ? Object.values(d) : list(d);
    const norm = s => s.trim().normalize('NFC').toLowerCase();
    const filename = s => typeof s === 'string' && s.trim() && !/[\u0000/\\]/.test(s) && s !== '..' && s !== '.';
    const validAvatar = s => filename(s) && s.endsWith('.png') && filename(s.replace('.png',''));
    const missing = new Set();
    const remember = avatar => {
        if (!validAvatar(avatar)) { issues.add('旧角色标识无法核实，请先确认。'); return; }
        if (!cards.has(avatar)) missing.add(avatar);
    };
    const sameSet = (a,b) => a.length === b.length && a.every(s => b.includes(s));
    const notify = text => progress(text);
    const guard = async (label, fn) => {
        try { return await fn(); }
        catch { issues.add(label); return undefined; }
    };
    const pool = async (all, fn) => {
        let index = 0;
        async function worker() { while (index < all.length) await fn(all[index++]); }
        await Promise.all(Array.from({length:Math.min(all.length,3)},worker));
    };
    const liveNames = () => list(worlds?.world_names ?? context?.getWorldInfoNames?.()).slice();
    const names = await guard('世界书目录未加载，请等待酒馆加载完成后再试。', liveNames) || [];
    const liveCards = await guard('角色列表未加载。', () => list(context?.characters).slice()) || [];
    const liveGroups = await guard('群组列表未加载。', () => list(context?.groups).slice()) || [];
    notify('正在核对世界书和角色列表');
    let freshNames;
    try {
        freshNames = list(await post('/api/worldinfo/list', {})).map(f => f.file_id ?? f.name);
        valid(freshNames.every(filename));
        if (!sameSet(freshNames, names)) issues.add('酒馆中的世界书列表有变化，请刷新后重新检查。');
    } catch {
        freshNames = [];
        // Earlier releases supply only the loaded world_names catalog.
        limitations.add('当前酒馆未返回独立世界书目录，已核对页面中的书名。若刚导入或改名，请刷新后重新检查。');
    }
    for (const name of new Set([...names, ...freshNames])) {
        if (!filename(name)) { issues.add('有世界书的文件名无法识别。'); continue; }
        const rec = {name, entries:null, signature:null, refs:new Map(), protect:new Set(), old:new Set(), notes:new Set()};
        // Hosts sanitize names before loading the file. Different disk names must not resolve to one target.
        if (/[<>:"|?*\u0000-\u001f\u007f-\u009f]/.test(name) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ||
            new TextEncoder().encode(name+'.json').length > 255) rec.protect.add('文件名可能被酒馆改写，请单独核对');
        byName.set(name,rec);
        if (!byId.has(norm(name))) byId.set(norm(name),[]);
        byId.get(norm(name)).push(rec);
    }
    for (const books of byId.values()) if (books.length > 1) {
        for (const book of books) book.protect.add('文件名存在大小写或字符形式冲突');
    }
    counts.worlds = byName.size;
    function add(names, type, label, avatar=null) {
        if (names == null) return;
        for (const n of typeof names === 'string' ? [names] : list(names)) {
            valid(typeof n === 'string');
            if (!n.trim()) continue;
            const hits = new Set(byId.get(norm(n)));
            if (/\.json$/i.test(n)) for (const b of byId.get(norm(n.slice(0,-5))) || []) hits.add(b);
            for (const b of hits) {
                if (type === 'protect') b.protect.add(label);
                else if (n !== b.name || hits.size !== 1) b.protect.add(label + '（书名近似或冲突）');
                else if (type === 'old') b.old.add(label);
                else b.refs.set(JSON.stringify([type,avatar,label]), {type,avatar,label});
            }
        }
    }
    const fields = new Set(['lorebook','lorebooks','world','worlds','worldinfo','worldbook','worldbooks',
        'worldname','worldnames','lorebookname','lorebooknames','worldbookname','worldbooknames','extrabooks','boundworlds']);
    function extraLinks(data, skip=[]) {
        const why = '其他扩展的世界书设置中出现同名';
        function walk(d, active, root=false) {
            if (Array.isArray(d)) for (const v of d) walk(v,active);
            else if (object(d)) {
                for (const [k,v] of Object.entries(d)) {
                    if (root && skip.includes(k)) continue;
                    if (active) add(k,'protect',why);
                    if (typeof v === 'object' || typeof v === 'string')
                        walk(v, active || fields.has(k.toLowerCase().replace(/[_-]/g,'')));
                }
            } else if (active && typeof d === 'string') add(d,'protect',why);
        }
        walk(data,false,true);
    }
    const freshCards = await guard('未能核实所有角色，请稍后重新检查。', async () => list(await post('/api/characters/all',{})));
    const freshGroups = await guard('未能核实所有群组，请稍后重新检查。', async () => list(await post('/api/groups/all',{})));
    const avatars = a => a.map(c => c?.avatar);
    const initialAvatars = avatars(liveCards);
    const groupIds = a => a.map(g => String(g?.id));
    if (freshCards && !sameSet(avatars(freshCards),avatars(liveCards))) issues.add('角色列表已变化，请刷新后重新检查。');
    if (freshGroups && !sameSet(groupIds(freshGroups),groupIds(liveGroups))) issues.add('群组列表已变化，请刷新后重新检查。');
    for (const c of [...liveCards,...(freshCards || [])]) {
        if (!validAvatar(c?.avatar)) { issues.add('有角色的文件名无法识别。'); continue; }
        cards.set(c.avatar,c);
    }
    const characters = [...cards.values()].map(c => ({avatar:c.avatar,name:String(c.name || c.avatar)}));
    counts.characters = characters.length;
    function card(c) {
        const avatar = c.avatar;
        const ext = c.data?.extensions || {};
        valid(object(ext));
        add(ext.world, 'primary', '角色主书 · ' + avatar, avatar);
        add(c.world,'primary','旧版角色主书 · ' + avatar, avatar);
        extraLinks(ext,['world']);
        if (c.data?.character_book) {
            const embedded = c.data.character_book.name ? [c.data.character_book.name] : [c.name + "'s Lorebook", c.name + '的世界书'];
            add(embedded.filter(n => n !== ext.world), 'protect', '现有角色的内置书同名 · ' + avatar);
        }
    }
    await guard('部分页面角色数据无法核对。', () => { for (const c of liveCards) card(c); });
    await pool([...cards.values()], async c => guard('角色详情未能读取 · ' + c.avatar, async () => {
        const full = c.shallow || !c.data ? await post('/api/characters/get', {avatar_url:c.avatar}) : c;
        valid(full?.avatar === c.avatar && !full.shallow && object(full.data));
        card(full);
    }));
    const links = (key,names,type,label) => {
        valid(typeof key === 'string' && key.trim());
        const found = characters.filter(c => norm(c.avatar) === norm(key) || norm(c.avatar.replace(/\.[^/.]+$/,'')) === norm(key));
        if (found.length) for (const c of found) add(names,type,label + ' · ' + c.avatar,c.avatar);
        else {
            remember(type === 'story' && key.endsWith('.png') ? key : key + '.png');
            add(names,'old',label + '原关联的角色已找不到 · ' + key);
        }
    };
    function metadata(meta, type, label, avatar=null) {
        valid(object(meta));
        add(meta.world_info,type,label,avatar);
        extraLinks(meta,['world_info']);
    }
    function active() {
        valid(object(worlds?.world_info));
        add(list(worlds.selected_world_info),'global','全局启用');
        const saved = worlds.getWorldInfoSettings?.()?.world_info ?? context.worldInfoSettings?.world_info;
        for (const info of new Set([worlds.world_info, saved])) {
            if (info == null) continue;
            if (!object(info)) { add(info,'global','全局启用'); continue; }
            add(info.globalSelect,'global','全局启用');
            for (const it of values(info.charLore ?? [])) links(it.name,it.extraBooks,'extra','角色附加书');
        }
        const power = context?.powerUserSettings;
        valid(object(power) && object(power.persona_descriptions));
        add(power.persona_description_lorebook,'persona','当前面具');
        counts.personas = Object.keys(power.persona_descriptions).length;
        for (const [id,d] of Object.entries(power.persona_descriptions)) {
            if (typeof d === 'string') continue;
            valid(object(d));
            add(d.lorebook,'persona','面具 · ' + (power.personas?.[id] || id));
        }
        valid(object(context.extensionSettings));
        for (const [namespace,prefs] of Object.entries(context.extensionSettings)) {
            if (!object(prefs)) continue;
            const theme = ['lanjiu_lumeow_ui','jianshe_theme','jianshe-zhuti'].includes(namespace);
            if (theme) {
                for (const store of [prefs.lastChats,prefs.notes,prefs.backgrounds,prefs.stats,prefs.greetingNames]) {
                    if (object(store)) for (const id of Object.keys(store)) if (id.endsWith('.png')) remember(id);
                }
            }
            if (theme && prefs.stories != null) {
                valid(object(prefs.stories));
                for (const [avatar,stories] of Object.entries(prefs.stories)) {
                    for (const story of values(stories)) if (story != null) {
                        valid(object(story));
                        links(avatar,story.world,'story','开场故事');
                    }
                }
            }
            extraLinks(prefs,theme ? ['stories'] : []);
        }
        metadata(context.chatMetadata,context.groupId == null ? 'chat':'group','当前打开的存档',
            context.groupId == null ? liveCards[context.characterId]?.avatar ?? null : null);
    }
    await guard('全局、面具、开场故事或当前存档信息未加载完整。', active);
    const groupChats = new Map();
    for (const g of [...liveGroups,...(freshGroups || [])]) await guard('有群组缺少标识、成员或存档列表。', () => {
        valid(g?.id != null && String(g.id).trim());
        const id = String(g.id), name = String(g.name || id);
        const members = list(g.members).slice();
        valid(members.every(filename));
        for (const m of members) if (m.endsWith('.png')) remember(m);
        const prior = groupMap.get(id);
        if (prior && !sameSet(prior.members,members)) issues.add('群组成员有变化，请刷新后重新检查。');
        groupMap.set(id,{id,name,members:[...new Set([...(prior?.members || []),...members])]});
        if (g.chat_metadata != null) metadata(g.chat_metadata,'group','旧版群聊 · ' + name);
        for (const m of values(g.past_metadata ?? {})) metadata(m,'group','群聊历史存档 · ' + name);
        const ids = new Set(list(g.chats).map(i => String(i ?? '')));
        if (g.chat_id != null) ids.add(String(g.chat_id));
        if (!ids.size && Number(g.chat_size) > 0) issues.add('群聊存档缺少标识 · ' + name);
        for (const key of ids) {
            if (!filename(key)) { issues.add('群聊存档缺少标识 · ' + name); continue; }
            groupChats.set(key,name);
        }
    });
    const groups = [...groupMap.values()];
    counts.groups = groups.length;
    notify('正在核对单聊和群聊存档');
    const chatKey = (avatar,file) => JSON.stringify([avatar,file]);
    const archiveId = f => f?.file_id || (typeof f?.file_name === 'string' && f.file_name.replace(/\.jsonl$/i,''));
    const checked = new Set(), visible = new Set();
    const recent = await guard('未能核查全部可见存档，包括无角色存档。', async () =>
        list(await post('/api/chats/recent',{metadata:true})));
    for (const f of recent || []) await guard('有存档缺少标识或无法核对绑定。', () => {
        const id = archiveId(f);
        valid(filename(id));
        const isGroup = f.group != null;
        const avatar = f.avatar ?? null;
        if (avatar) remember(avatar);
        if (isGroup && !groupChats.has(id)) groupChats.set(id,groupMap.get(String(f.group))?.name || '其他群聊');
        const key = isGroup ? chatKey(null,id) : chatKey(avatar || '',id);
        visible.add(key);
        if (f.chat_metadata != null) {
            metadata(f.chat_metadata,isGroup ? 'group' : 'chat',isGroup ? '群聊存档 · ' + groupChats.get(id) : '单聊存档 · ' + (avatar || '无角色'), avatar);
            checked.add(key);
        } else if (!avatar && !isGroup) issues.add('有无角色存档未返回绑定信息。');
    });
    function archiveHeader(response,type,label,avatar=null) {
        const first = list(response)[0];
        valid(object(first));
        if (first.chat_metadata != null) metadata(first.chat_metadata,type,label,avatar);
        else if ('mes' in first || 'name' in first || 'character_name' in first || 'user_name' in first) {
            limitations.add('部分旧存档没有独立绑定信息，建议在清理前单独确认。');
        } else valid(false);
    }
    let done = 0;
    const targets = [...cards.values(), ...Array.from(missing,avatar => ({avatar,missing:true}))];
    counts.retainedChecks = missing.size;
    await pool(targets, async c => guard('无法核对角色存档 · ' + c.avatar, async () => {
        const avatar = c.avatar;
        const data = await post('/api/characters/chats',{avatar_url:avatar,simple:true});
        if (data?.error) {
            if (recent && (c.missing || c.chat_size === 0) && !recent.some(f => f?.avatar === avatar)) {
                if (c.missing) {
                    limitations.add('部分旧角色的存档目录不存在或无法访问，清理前请核实保留的聊天。');
                    return;
                }
                limitations.add('有零聊天记录的角色未返回存档目录，已交叉核对可见记录。');
                return;
            }
            valid(false);
        }
        const files = values(data);
        if (!files.length && Number(c.chat_size) > 0) issues.add('有聊天数据但未列出存档 · ' + avatar);
        for (const file of files) {
            const id = archiveId(file);
            if (!filename(id)) { issues.add('单聊存档缺少标识 · ' + avatar); continue; }
            const key = chatKey(avatar,id);
            visible.add(key);
            if (checked.has(key)) continue;
            await guard('单聊存档头无法读取 · ' + avatar, async () => {
                const label = '单聊存档 · ' + avatar;
                if (file.chat_metadata != null) metadata(file.chat_metadata,'chat',label,avatar);
                else archiveHeader(await post('/api/chats/get',{avatar_url:avatar,file_name:id}),'chat',label,avatar);
                checked.add(key);
            });
        }
        notify('正在核对角色存档 ' + (++done) + ' / ' + targets.length);
    }));
    await pool([...groupChats],async ([id,name]) => guard('无法核对群聊存档 · ' + name, async () => {
        const key = chatKey(null,id);
        visible.add(key);
        if (checked.has(key)) return;
        archiveHeader(await post('/api/chats/group/get',{id}),'group','群聊存档 · ' + name);
        checked.add(key);
    }));
    if ([...visible].some(k => !checked.has(k))) issues.add('部分存档缺少绑定数据，暂不清理。');
    counts.groupChats = groupChats.size;
    counts.chats = visible.size - groupChats.size;
    done = 0;
    const inspectBooks = [...byName.values()].filter(book=>!focusBooks||focusBooks.includes(book.name));
    await pool(inspectBooks, async book => guard('无法读取世界书 · ' + book.name, async () => {
        const d = await post('/api/worldinfo/get',{name:book.name});
        const entries = values(d.entries);
        book.entries = entries.length;
        book.signature = worldSignature(d);
        if (d.originalData) book.notes.add('有原始导入数据，无法据此确认原角色');
        for (const entry of entries) {
            valid(object(entry));
            const filter = entry.characterFilter || entry.character_filter;
            if (filter?.names?.length || filter?.tags?.length) book.protect.add('含角色或标签筛选条件');
        }
        notify('正在核对世界书 ' + (++done) + ' / ' + inspectBooks.length);
    }));
    await guard('核查期间重新读取绑定失败。', () => {
        if (!sameSet(liveNames(),names) || !sameSet(avatars(context.characters),initialAvatars)) {
            issues.add('核查期间角色或书目已变化，请重新检查。');
        }
        for (const c of context.characters) card(c);
        active();
        if (missing.size !== counts.retainedChecks) issues.add('核查期间旧角色线索有变化，请重新检查。');
    });
    const complete = !issues.size;
    const rows = inspectBooks.map(b => {
        const refs = [...b.refs.values()].sort((x,y) => x.label.localeCompare(y.label) || x.type.localeCompare(y.type));
        const avatars = [...new Set(refs.filter(r => ['primary','extra','story'].includes(r.type)).map(r => r.avatar))];
        const persistent = !!b.protect.size || !!(refs.length && b.old.size) || refs.some(r => ['global','persona','chat','group'].includes(r.type));
        const status = refs.length ? 'linked' : !complete ? 'incomplete' : b.protect.size ? 'protected' : b.old.size ? 'historical' : 'unknown';
        return {name:b.name, entries:b.entries, signature:b.signature, status, eligible:complete && !refs.length && !persistent,
            avatars, persistent, refs, references:refs.map(r => r.label), hints:[...b.protect,...b.old,...b.notes].sort()};
    });
    return {complete,issues:[...issues],limitations:[...limitations],counts,groups,characters,rows};
}

async function main(argv) {
    if (argv.length === 1 && argv[0] === '--help') return console.log(usage);
    const protect = argv.includes('--protect');
    if (protect) {
        const i = argv.indexOf('--protect');
        need(i % 2 === 0 && i === argv.lastIndexOf('--protect'),usage);
        argv.splice(i,1);
    }
    const profile = locate(argv);
    const result = await inspect(profile,scanInventory,protect);
    console.log(result.text);
    if (!result.complete) process.exitCode = 2;
}
if (require.main === module) main(process.argv.slice(2)).catch(e=>{
    const print = process.argv.slice(2).includes('--protect') ? console.error : console.log;
    print('检查未完成，未改动数据。'+(e instanceof Notice ? e.message : '请检查目录、权限和用户设置文件。')+' 暂时全部保留。');
    process.exitCode = 2;
});
