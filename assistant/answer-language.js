const terms=[
    [/\bAPI[ _-]?key\b/gi,'连接密钥'],[/\bAPI\b/gi,'接口'],[/\bAI\b/gi,'模型'],
    [/\bURL\b/gi,'地址'],[/\btokens?\b/gi,'文字计数单位'],[/\bFAQ\b/gi,'常见问题'],
    [/\bSillyTavern\b/gi,'酒馆'],[/\buser\b/gi,'用户'],[/\bchar\b/gi,'角色'],
];
export function plainChinese(input){
    let text=String(input??'').trim();
    for(const [pattern,value] of terms)text=text.replace(pattern,value);
    return text;
}
// Error codes, verbatim messages and technical examples are shown in their own fields.
export function chineseAnswer(input){
    const text=plainChinese(input);
    return /[\u3400-\u9fff]/.test(text) && !/[a-z]/i.test(text)?text:'';
}
