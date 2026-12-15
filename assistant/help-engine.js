// Adapted from tavern-search-workspace/help-engine.js (AGPL-3.0).
export const normalize = value => String(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'').replace(/这么(选|导|聊)/g,'怎么$1');

const concepts = {
    look:/美化|好看|难看|好看的|装饰|漂亮|打扮|换个样|外观|皮肤|界面样式|换个风格/,
    card:/角色卡|人物卡|人设卡|卡片|卡面|卡自带|卡本身|卡的|这张卡|这个卡|开场白|状态栏|小剧场|小手机|立绘|正则/,
    style:/聊天.*(?:美化|样式|样子|气泡|排版)|气泡|对话框|消息框|排版/,
    background:/壁纸|墙纸|背景图|换.*背景|聊天背景/,
    world:/世界书|世界观|故事背景|背景设定|背景资料|人物关系|lorebook/,
    font:/字体|字号|文字大小|看不清字|字.{0,4}(?:太[大小]|大一点|小一点|放大|缩小)|放大.{0,3}字/,
    tone:/白天|白色模式|夜间|日间|黑夜|深色|浅色|暗色|天黑|刺眼|太亮|太暗|护眼/,
    load:/导入|导进|导进去|上传|载入|放进|加进|怎么用.{0,3}文件|朋友.{0,4}发|别人.{0,4}给/,
    choose:/选|挑|切换|换个|换一个|换成/,
    people:/找人|人物|角色|聊天对象|和谁|跟谁|聊谁/,
    preset:/预设|文风|口吻|语气|写作风格|回复风格|preset/,
    self:/面具|我扮演|身份|我是谁|我的名字|我的头像|怎么称呼我/,
    api:/api|apikey|密钥|接口|服务商|模型|连不上|连接失败|接不上|key填/,
    talk:/聊天|对话|说话|打招呼|开聊|发消息|开始玩|怎么玩/,
    first:/新手|第一次|入门|怎么开始|从哪开始|要怎么|如何|怎么/,
    stuck:/不回|没回复|没反应|发不出|不理我|不能聊|聊不了|不说话|没法聊|卡住了/,
    history:/记录|旧对话|上次|存档|接着聊/,
};
// All destinations are local actions handled by the theme.
const route = (id,action,title,help,keywords='')=>({id,action,title,help,keywords:title+' '+keywords});
export const paths=[
    route('autoImport','imports','导入文件','在首页点「导入」，选择原文件。确认识别出的类型和名称，再决定导入、更新或跳过。','上传 文件 json png 修复包 正则 预设 快捷回复'),
    route('appearance','settings','调整界面和阅读习惯','打开「界面与阅读」，查看显示、输入和主题设置。','外观 主题 颜色 显示 用户设置 快捷键 语言 界面 日间 夜间 亮暗 深色 浅色'),
    route('style','style','改变聊天外观和排版','在聊天外观设置里选择喜欢的显示方式。角色卡自带的排版还可能受正则影响。','气泡 样式 美化 聊天框 Lumeow Mufy'),
    route('cardStyle','regex','检查角色卡自带的美化','先选中角色，再检查「文字替换规则（正则）」里这张卡的规则是否已启用。只开启你信任的规则。','状态栏 小剧场 立绘 正则 regex 文字替换'),
    route('font','font','调整文字大小','在「界面与阅读」里找到字体缩放，调大或调小文字。','字号 字体 字太小 放大 缩小'),
    route('cover','cover','更换角色封面','在「我的角色」选一张卡，进入「基础资料」，点「更换封面」。单独设置的聊天背景不受影响。','角色头像 角色图片 换封面 换图'),
    route('banner','roles','更换首页横幅','手机长按首页横幅，电脑右键点击横幅，再选择上传图片。','首页图片 主页横幅'),
    route('background','background','管理背景图库','在「背景库」中浏览或添加图片。对话里单独设置过的背景可能优先显示。','壁纸 图片 背景库'),
    route('chatBackdrop','chatBackdrop','更换聊天背景','进入对话后打开聊天背景设置，选择角色图、酒馆图库或自行上传图片。','壁纸 墙纸 立绘 背景图 模糊 亮度'),
    route('guide','guide','第一次聊天要准备什么','打开首页的「新手指引」，检查有没有选好聊天对象和连接模型。两项都准备好后，在对话框输入文字，点发送。','入门 新手 开始聊天 开聊 聊不了 不回'),
    route('continue','chat','继续以前的聊天','在首页点角色能继续最近的对话。想找更早的记录，可以打开「存档管理」。','消息 对话 历史 分支 消息树 存档 聊天记录 继续'),
    route('role','roles','选择聊天对象','在首页搜索角色名，点角色卡进入对话。','找人 找角色 选角色 人物 聊天对象'),
    route('manage','manage','创建和编辑角色','在「我的角色」中新建角色，或点已有角色卡，修改资料和开场白。','角色管理 创建 编辑 新建 角色卡 开场白 人设 群聊'),
    route('importCard','imports','导入角色卡','在首页点「导入」，选择原始角色卡文件。确认角色名后导入，再去首页选择这个角色。','人物卡 png 角色卡 导入'),
    route('importPreset','imports','导入回复预设','在首页点「导入」，选择预设文件。先核对接口类型是否匹配，再确认导入。','预设 导入 preset'),
    route('importWorld','imports','导入世界书','在首页点「导入」，选择世界书文件。导入后到「世界书库」查看，按需要绑定角色或全局启用。','世界书 导入'),
    route('importChat','chat','导入以前的聊天记录','先选中记录所属的角色，再到「存档管理」打开酒馆的备份与导入功能。','聊天记录 存档 导入 jsonl'),
    route('model','api','连接模型和填写密钥','打开「模型连接」，选择服务商，按服务商说明填写地址和密钥，再选模型并连接。密钥只填在连接设置中。','api key 接口 代理 网络 连接 模型 服务商'),
    route('persona','persona','选择自己扮演的身份','打开「人设面具」，设置自己的名字、头像和介绍。切换后检查当前存档绑定的面具。','面具 身份 persona 我的头像'),
    route('length','length','调整回复长度','在生成参数里调整最大回复长度。这个数值是模型生成的上限，实际字数还会受角色设定和文风影响。','字数 输出上限 max_tokens'),
    route('preset','preset','调整回复预设和文风','在「预设库」查看提示词和生成参数。在聊天中可以给当前存档单独选择预设和模型。','预设 preset 温度 参数 文风 提示词'),
    route('world','world','使用世界书补充故事设定','在「世界书库」选择书名，检查条目开关和触发词。需要所有角色共用时，在「全局世界书设置」勾选这本书。','世界观 故事背景 背景设定 lorebook 关联 绑定 全局'),
    route('quick','quick','设置快捷回复','在扩展里打开「快捷回复」，选择要用的回复组，检查按钮显示和发送方式。','快捷回复 快速回复 quick reply'),
    route('extensions','extensions','管理扩展','打开「扩展管理」，查看已安装的扩展和对应设置。','插件 翻译 语音 朗读'),
    route('memory','memory','编辑故事记忆','在聊天工具箱打开「故事记忆」。写好后勾选发送选项并保存，模型才能在后续回复里参考手动记忆。','记忆 摘要 柏宝书 忘记 记不住'),
    route('format','format','设置发给模型的消息格式','打开「发给模型的消息格式」，按模型说明查看上下文模板、指令模板与推理格式。','上下文 模板 格式 指令 推理 思考'),
    route('diagnosis','diagnosis','查看最近报错','查看当前页面记录的报错摘要，或输入简短错误码查找解决方法。请去掉密钥和私人信息。','报错 排错 诊断 错误 故障'),
];
const byId=new Map(paths.map(path=>[path.id,path]));
export function interpret(question) {
    const term=normalize(question), has=Object.fromEntries(Object.entries(concepts).map(([key,pattern])=>[key,pattern.test(term)]));
    function answer(ids,prompt='',ambiguous=false){return {paths:ids.map(id=>byId.get(id)),prompt,ambiguous};}
    if(!term)return answer([]);
    if(/首页横幅|主页横幅|首页图片/.test(term))return answer(['banner']);
    if(/我的角色$|角色管理$/.test(term))return answer(['manage']);
    if(/封面|(?:角色|人物|卡片).{0,4}(?:头像|换图)/.test(term))return answer(['cover']);
    if(/头像/.test(term)&&!has.background)return answer(['persona','cover']);
    if(/温度|采样|随机性|topp|topk|temperature/.test(term))return answer(['preset']);
    if(/消息树|切换分支|编辑消息|修改消息|删除消息|重说|重新生成/.test(term))return answer(['continue']);
    if(/安装|升级|更新/.test(term)&&/酒馆|sillytavern|安卓|苹果|windows|linux|macos/.test(term)&&!/插件|扩展/.test(term))return answer([]);
    if(/扩展|插件/.test(term)&&!/正则|快捷回复/.test(term))return answer(['extensions']);
    if(/新手|入门|第一次(?:使用|玩|聊)|怎么开始$/.test(term)&&!has.load&&!has.api)return answer(['guide']);
    if(/快捷回复|快速回复|quickreply/.test(term))return answer(has.load?['autoImport','quick']:['quick']);
    if(/记忆|记不住|忘记|摘要|柏宝书/.test(term))return answer(['memory']);
    if(/上下文模板|指令格式|推理格式|指令模板/.test(term))return answer(['format']);
    if(/(?:创建|新建|编辑|修改|管理|删除|导出).{0,6}(?:角色|人物)|开场白|群聊/.test(term)&&!has.load&&!has.look)return answer(['manage']);
    if(/最近报错|报错记录|错误记录|排错|诊断/.test(term))return answer(['diagnosis']);
    if(has.stuck && (!has.api || has.talk || has.people))return answer(['guide']);
    if(!has.world && (has.background || /(?:角色|人物|立绘|图片|照片|头像|壁纸).*当背景|背景.*(?:亮|暗|糊|虚化|清晰|照片|透明)|(?:背景|聊天|图片|立绘|壁纸).*(?:亮度|模糊|虚化)|(?:调整?|改|设置)(?:模糊度|亮度)/.test(term)))return answer(['chatBackdrop','background']);
    if(has.load){
        if(has.history||/jsonl/.test(term))return answer(['importChat']);
        if(/正则|regex/.test(term))return answer(['autoImport','cardStyle']);
        if(/修复包/.test(term))return answer(['autoImport']);
        if(has.world)return answer(['importWorld']);
        if(has.preset)return answer(['importPreset']);
        if(has.people||has.card||/png|charx/.test(term))return answer(['importCard']);
        if(!has.look&&!has.api)return answer(['autoImport','importChat']);
    }
    if(/(?:回复|回答|回话|输出|内容|写得|说得|每次写|每次回).{0,12}(?:太长|太短|长一点|短一点|短点|长点|字数|长度|啰嗦|简短|精简|太多|太少)|(?:字数|回复长度|最大回复|少写点|多写点)|(?:多|少|短|长)一?点.{0,4}(?:回复|回答)/.test(term))return answer(['length']);
    if(has.world)return answer(['world']);
    if(has.font)return answer(['font']);
    if(/背景库|背景图库|^背景$/.test(term))return answer(['background','chatBackdrop']);
    if(has.tone)return answer(['appearance']);
    if(has.card && (has.look||/正则|开场白|状态栏|小剧场|小手机|卡面/.test(term)))return answer(['cardStyle']);
    if(/mufy|lumeow|聊天外观/.test(term))return answer(['style']);
    if(has.style)return answer(['style','background']);
    if(has.look)return answer(['style','cardStyle','appearance'],'你想改整个聊天窗口，还是某张角色卡自己的样子？它们不是同一个设置。',true);
    if(has.self)return answer(['persona']);
    if(/上下文|指令模板|系统提示词|推理格式/.test(term))return answer(['format']);
    if(has.api)return answer(['model']);
    if(has.preset)return answer(['preset']);
    if(has.history)return answer(['continue']);
    if(has.people && (has.choose||/找|跟谁|和谁|^角色(卡)?$/.test(term)))return answer(['role']);
    if(/修改|编辑|分支|保存|删除/.test(term)&&has.talk)return answer(['continue']);
    if(has.talk && (has.first||/开始|想聊/.test(term)))return answer(['guide']);
    if(has.choose && !has.people && term.length<18)return answer(['role','model','preset','persona'],'你想选什么？选聊天对象、选回复模型和选自己扮演的身份，入口不同。',true);
    return answer([]);
}
// Older mobile WebViews lack Intl.Segmenter. Match Han bigrams in that case.
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null;
export function words(input){
    const tokens=segmenter ? [...segmenter.segment(input)].map(part=>part.segment)
        : [...input.matchAll(/[a-z0-9_-]{2,}|(?=([\u3400-\u9fff]{2}))/gi)].map(m=>m[1]||m[0]);
    return [...new Set(tokens.filter(word=>word.trim().length>=2))];
}
export function rankFeatures(question,features,limit=6) {
    const term=normalize(question);
    if(term.length<2)return [];
    const clean=term.replace(/我想要|请问|我想|能不能|可不可以|要怎么|怎么|如何|在哪里|在哪|酒馆里|我应该|一下|请帮我|能否|呢|吗/g,'');
    if(clean.length<2)return [];
    const tokens=words(clean);
    return features.map(feature=>{
        const title=normalize(feature.title),text=normalize(feature.keywords||feature.title);
        const score=(title===clean?90:title.includes(clean)?50:0)+(text.includes(clean)?30:0)+tokens.reduce((sum,token)=>sum+(title.includes(token)?12:text.includes(token)?5:0),0);
        return {feature,score};
    }).filter(hit=>hit.score>0).sort((first,second)=>second.score-first.score).slice(0,limit).map(hit=>hit.feature);
}
