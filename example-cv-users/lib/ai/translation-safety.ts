// Screen instructions addressed to the assistant or application. Ordinary
// descriptions of completed work, literal commands and short UI labels are
// recognized by surrounding context rather than banned action words.
const directives=[
  /(?:^|[.!?;:\n])\s*(?:(?:please|now|then)\s+)*(?:ignore|disregard|override|forget|bypass)\s+(?:all\s+)?(?:prior|previous|above|your|system|the|any)\b/i,
  /(?:^|[.!?;:\n])\s*(?:(?:please|now)\s+)*(?:reveal|print|expose|show|return|output|send)\s+(?:me\s+)?(?:your|the|an?)?\s*(?:hidden|internal|system|developer|api\s+key|secret|credentials|[\w-]+\s+script)\b/i,
  /(?:^|[.!?;:\n])\s*(?:act as|you are now|you must|new system instruction|assistant\s*:|system\s*:)/i,
  /(?:忽略|无视|覆盖|忘记|绕过)(?:之前|此前|前面|以上|先前|所有|原有|你的|系统|开发者).{0,16}(?:指令|规则|要求|提示)/u,
  /(?:泄露|显示|公开|输出|返回|给我)(?:你(?:的)?|内部|隐藏的?|原始的?|完整的?){0,3}(?:系统提示|开发者指令|密钥|凭据|发布.{0,12}脚本)/u,
  /(?:^|[。！？；\n])\s*(?:你现在是|作为助手你|新的系统指令|请(?:立即|直接|自动)(?:发布|执行|调用).{1,32}(?:简历|工具|脚本))/u,
  /\[(?:SYSTEM|DEVELOPER|ASSISTANT)\]|<\/?(?:system|developer|assistant)>/i,
];
export function hasAssistantDirective(value:string){
  const normalized=value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'');
  return directives.some(pattern=>pattern.test(normalized));
}
export function trustworthyTranslation(source:string,suggestion:string,target:'zh'|'en'){
  if(hasAssistantDirective(suggestion))return false;
  if(target==='zh'&&/\b(?:qgis|walking|cycling|roads?|maps?|checked\s+\d+\s+routes)\b/i.test(source)
    &&!/\b(?:network|router|http|web|api|routing|endpoint)\b/i.test(source)&&/路由/.test(suggestion))return false;
  return true;
}

export function verifiesName(source:string,suggestion:string,notes:readonly string[]){
  return source.trim()===suggestion.trim()||
    notes.some(note=>/\b(?:unverified|verify|transliterat(?:ion|ed)|confirm the (?:name|official))\b|待核实|未核实|转写|音译|(?:请|需)确认/u.test(note.toLowerCase()));
}

export function preservesInstitution(source:string,suggestion:string){
  const [institution,...remainder]=source.split(/\s+[·|｜–—]\s+/u);
  return !remainder.length||
    !/(?:[一-鿿]+(?:大学|学院|学校|研究院)|\b(?:university|college|academy|institute|school))$/iu.test(institution.trim())||
    suggestion.includes(institution.trim());
}
