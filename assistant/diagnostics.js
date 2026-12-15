// Adapted from tavern-search-workspace/diagnostics.js (AGPL-3.0).
const rules=[
    ['save',/could not be saved|unable to save|failed to save|无法保存|保存失败|保存不了/i,'这次修改还没保存','先复制刚刚输入的文字。另开一个页面，用平时的地址进入酒馆。能打开后，回到原页面再点保存。','聊天 保存',''],
    ['csrf',/csrf/i,'酒馆需要重新确认你的登录状态','先复制还没发送或保存的文字。重新打开你平时用的酒馆地址，登录后再试。','session 多用户',''],
    ['card',/could not import character|invalid character card|角色卡.*(?:无效|损坏|导入失败)|无法导入角色|导入角色.*失败/i,'酒馆没能读出这张角色卡','在首页点「导入」，选择分享者发来的原文件。如果收到的是聊天截图或压缩过的图片，请对方再发一次原文件。','角色卡 导入失败','manage'],
    ['world',/world info.*(?:invalid|no entries)|failed to import world|世界书.*(?:无效|没有条目|导入失败)|导入世界书.*失败/i,'酒馆没能读出这本世界书','在首页点「导入」，选中原文件，看识别结果是不是世界书。如果仍然失败，请分享者重新导出一份。','世界书 导入','world'],
    ['quota',/insufficient[_ ]quota|exceeded.*current quota|余额不足|额度耗尽|配额不足/i,'这个账号的可用额度可能用完了','打开提供模型服务的网站，登录你拿密钥时用的账号，查看剩余额度。还有额度的话，再看看它有没有限制每分钟能发几次消息。','API quota','api'],
    ['auth',/\b401\b|unauthorized|invalid[_ ]api[_ ]key|incorrect api key|密钥无效|身份验证失败/i,'连接时没能验证你的身份','如果刚才在连模型，打开「模型连接」，选好服务商，把这家的密钥重新粘贴进去，再点「连接」。如果刚才在登录酒馆，先重新登录。','API key connection','api'],
    ['access',/\b403\b|forbidden|permission denied|权限不足|没有权限/i,'当前账号没有使用权限','如果刚才在连模型，到服务商网站看这个账号能用哪些模型，再回来选择其中一个。如果打开酒馆时就被拦住，请酒馆管理员检查你的访问权限。','API forbidden 权限','api'],
    ['limit',/\b429\b|rate[_ ]limit|too many requests|请求过于频繁|限流/i,'请求可能触发了频率限制','先停一下。如果原提示写了要等多久，等够时间再发一次。如果还是同样的提示，到服务商网站看账号的使用限额。','API rate limit','api'],
    ['url',/invalid.*(?:endpoint|url)|not a valid url|不是有效的\s*url|无效的.*(?:端点|url)|端点.*无效|地址.*无效/i,'连接地址可能填错了','在服务商的连接说明里找到它提供给酒馆使用的地址。把整段复制到连接设置的地址栏，再点「连接」。','custom endpoint connection','api'],
    ['missing',/\b404\b|model[_ ]not[_ ]found|模型不存在/i,'没找到这个地址或模型','把连接设置里的地址和服务商给你的地址对照一下。然后打开模型列表，选一个这个账号可以用的模型再试。','model endpoint','api'],
    ['context',/context[_ ]length|maximum context|too many tokens|上下文.*(?:超|过长)|提示词都没空间/i,'这次发给模型的文字可能太多了','保留当前聊天，另开一段对话，只发一句短消息。如果新对话能回复，再回到原对话，减少一次发送的聊天记录或背景资料。','上下文 context length','preset'],
    ['timeout',/timed?\s*out|timeout|etimedout|超时|\b504\b/i,'等了太久，还没收到回复','稍等一会儿，再发一句短消息试试。如果每次都要等很久，去服务商网站看看有没有维护通知。','API timeout','api'],
    ['network',/failed to fetch|networkerror|network error|econnrefused|econnreset|enotfound|无法访问 ST 服务器|st server cannot be reached|网络错误|连接被拒绝/i,'未能连上酒馆或模型服务','先确认酒馆页面能打开，再检查运行酒馆的设备能否访问模型服务。如果模型也装在电脑上，看看它是否已经启动，再回酒馆点「连接」。','self-hosted api 网络','api'],
    ['connection',/连不上|连接不上|连接失败|无法连接|未连接|no.connection|not connected/i,'模型还没连上','在「模型连接」核对接口类型、服务商和模型。检查地址和密钥后再点连接。','API 连接','api'],
    ['preset',/invalid preset|预设.*(?:无效|导入失败|不兼容)|导入预设.*失败/i,'预设可能与当前接口不兼容','保留原文件，先查看预设适用的接口类型，再检查当前连接是否匹配。','预设 接口','preset'],
    ['trigger',/世界书.*(?:失效|不生效|没生效|没触发|不触发)/,'世界书条目没有触发','检查是否绑定了这本书，条目是否开启，最近的对话里有没有触发词。','世界书 条目','world'],
    ['regex',/正则.*(?:失效|不生效|没生效|报错)/,'正则规则没有按预期生效','先检查当前角色的规则是否启用，再核对规则匹配的内容和显示范围。只启用可信来源的规则。','正则','regex'],
    ['reply',/不回我|不回复|没有回复|没回复|没反应|发不出|聊不了|不说话|不能聊|不理我/,'角色没有回复','先用「新手指引」检查角色和模型连接。两项都正常时，再查看上次发送时有没有报错。','第一次聊天','guide'],
    ['service',/\b50[023]\b|bad gateway|service unavailable|internal server error/i,'这次请求没能处理完','稍等一会儿，再试一次。如果还是同样的报错，看看酒馆能不能正常打开，再到模型服务的网站看有没有维护通知。','API connection','api'],
];
const unknown={id:'unknown',title:'暂时无法判断原因',step:'请查看酒馆的原始提示，记下出错时的操作和错误码。可以输入错误码继续排查，请删去密钥和私人信息。',terms:'FAQ 常见问题',page:'guide'};
export function diagnose(text){
    const input=String(text?.message||text||'').slice(0,4000).normalize('NFKC');
    const match=rules.find(([, ,title])=>input.endsWith(title)) || rules.find(([,pattern])=>pattern.test(input));
    if(!match)return unknown;
    const [id,,title,step,terms,page]=match;
    return {id,title,step,terms,page};
}
export function wantsDiagnosis(text){
    return /报错|出错|错误|排查|故障|连不上|连接不上|链接不上|连接失败|连不起来|无法连接|无法访问|联不上|接不上|不通|超时|失败|保存不了|导不进|打不开|没反应|失效|加载不出|发不出去|用不了|不生效|\berror\b/i.test(text)||diagnose(text).id!=='unknown';
}

// Extract known error fragments instead of trying to remove every possible secret
// from a free-form response. Discard all other text, URLs, names and request data.
const detailPatterns = [
    /\b(?:HTTP(?:\/\d(?:\.\d)?)?\s+)?[45]\d\d\b/gi,
    /\b(?:E(?:CONNRESET|CONNREFUSED|TIMEDOUT|NOTFOUND|PIPE|AI_AGAIN|HOSTUNREACH)|ERR_(?:NETWORK|CONNECTION_REFUSED|CONNECTION_RESET|TIMED_OUT|NAME_NOT_RESOLVED)|TypeError|SyntaxError|ReferenceError|NetworkError|CSRF)\b/gi,
    /\b(?:unauthorized|forbidden|permission denied|not found|bad request|bad gateway|gateway time[ _-]?out|service unavailable|internal server error|payload too large|failed to fetch|network error|fetch failed|timed?\s*out|timeout|request failed)\b/gi,
    /\b(?:invalid[ _]api[ _]key|incorrect api key|invalid[ _]request[ _]error|insufficient[ _]quota|quota exceeded|rate[ _]limit(?:[ _]exceeded)?|too many requests|model[ _]not[ _]found|invalid (?:url|endpoint)|not connected)\b/gi,
    /\b(?:(?:maximum )?context[ _]length(?:[ _]exceeded| is \d{1,8} tokens)?|too many tokens|retry[ -]after:? \d{1,4}|invalid character card|could not import character|failed to import world|failed to save)\b/gi,
    /(?:角色卡|角色|世界书|预设|模型|对话|消息|聊天记录|正则|身份|网络)?(?:无法保存|保存失败|导入失败|加载失败|连接失败|网络错误|连接被拒绝|请求超时|连接超时|验证失败|无效|损坏|未连接|不兼容|不存在)|权限不足|密钥无效|余额不足|额度耗尽|配额不足|请求过于频繁|上下文过长/g,
];
function errorDetail(text) {
    const matches = detailPatterns.flatMap(pattern => [...text.matchAll(pattern)]);
    const ordered = matches.sort((a, b) => a.index - b.index).map(match => match[0]);
    return [...new Set(ordered)].slice(0, 10).join(' · ');
}

export function watchErrors(report) {
    if (!globalThis.document?.body || typeof report !== 'function') return () => {};
    let previous = '', lastTime = 0, active = true;
    const inspect = (value, source, errorsOnly = false) => {
        if (!active || typeof value !== 'string' || !value.trim()) return;
        const text = value.slice(0, 4000);
        const info = diagnose(text);
        if (errorsOnly && info.id === 'unknown' && !wantsDiagnosis(text) && !/failure|failed|exception|异常/i.test(text)) return;
        const code = text.match(/\b(?:400|401|402|403|404|408|413|422|429|500|502|503|504)\b/)?.[0];
        const summary = [source, code && 'HTTP ' + code, info.id === 'unknown' ? '未识别到常见错误' : info.title].filter(Boolean).join(' · ');
        const now = Date.now();
        if (summary === previous && now - lastTime < 3000) return;
        previous = summary;
        lastTime = now;
        report(summary, errorDetail(text) || summary);
    };

    const selector = '#toast-container .toast-error, #toast-container .toast-warning, .lj-toast, dialog.popup[open] .popup-content';
    const inspectNotice = node => {
        if (!node.isConnected || node.querySelector('form, textarea, input, select, [contenteditable=true]')) return;
        const popup = node.matches('.popup-content');
        if (popup && !/error|failed|failure|exception|报错|错误|失败|异常/i.test(node.textContent.slice(0, 120))) return;
        inspect(node.textContent, popup ? '酒馆报错窗口' : '酒馆提示', !node.matches('.toast-error'));
    };
    const observer = new MutationObserver(records => {
        const changed = new Set();
        for (const record of records) {
            const owner = (record.target.nodeType === 1 ? record.target : record.target.parentElement)?.closest(selector);
            if (owner) changed.add(owner);
            if (record.type === 'attributes') record.target.querySelectorAll(selector).forEach(node => changed.add(node));
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.matches(selector)) changed.add(node);
                if (node.childElementCount) node.querySelectorAll(selector).forEach(child => changed.add(child));
            }
        }
        changed.forEach(inspectNotice);
    });
    observer.observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['open']});
    document.querySelectorAll(selector).forEach(inspectNotice);

    // Observe status codes without intercepting requests, headers or response bodies.
    let traffic;
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('resource')) {
        traffic = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
                if (!(entry.responseStatus >= 400) || !['fetch','xmlhttprequest'].includes(entry.initiatorType)) continue;
                const url = new URL(entry.name, location.href);
                if (url.origin !== location.origin || !/^\/api\/(backends|chats|characters|worldinfo)\//.test(url.pathname)) continue;
                inspect(String(entry.responseStatus), '酒馆请求');
            }
        });
        traffic.observe({entryTypes:['resource']});
    }
    const runtime = event => {
        if (event.message && !/ResizeObserver loop|^Script error\.?$/i.test(event.message)) inspect(event.message, '页面运行错误');
    };
    const rejected = event => {
        if (event.reason?.name !== 'AbortError') inspect(event.reason?.message || event.reason, '页面操作出错');
    };
    window.addEventListener('error', runtime);
    window.addEventListener('unhandledrejection', rejected);
    return () => {
        active = false;
        observer.disconnect();
        traffic?.disconnect();
        window.removeEventListener('error', runtime);
        window.removeEventListener('unhandledrejection', rejected);
    };
}
