// Source-only annotations: never project these strings into a profile, a
// machine-match criterion or a model request. Keep ambiguous logic intact.
const tags={
 title:['岗位名称','Job title'],company:['企业名称','Company'],location:['工作地点原文','Location as written'],
 preferred:['语言加分','Preferred language'],language:['语言要求原文','Language as written'],
 waived:['经验豁免 · 不计缺口','Experience waived · not a gap'],
 either:['至少一项 · 不要求同时具备','At least one · not all required'],
 alt:['备选关系','Alternatives'],group:['组合条件','Grouped clause'],check:['待核对','Check wording'],
 pay:['薪资原文','Pay as written'],time:['工作时间原文','Schedule as written'],
 education:['学历原文','Education as written'],duties:['工作职责原文','Responsibilities as written'],
 required:['任职要求原文','Requirements as written'],experience:['经验要求原文','Experience as written']
} as const;
type Tag=keyof typeof tags;
const explicitChoice=/^(?:Python|SQL|R|Go|Tableau|Power BI|SketchUp|AutoCAD|Excel|Java|C\+\+|React|Figma|Rust|TypeScript)$/iu;
function identify(s:string):[Tag,boolean]{
 if(/[()（）]/u.test(s))return ['group',true];
 if(/^(?:岗位名称|职位名称|公司名称|企业名称|工作地点|job title|position|location|company|employer)\s*[:：]\s*\S/iu.test(s)){
   if(/(?:不是|不招|并非|无关|不含|除外|待定|未知|\b(?:not|except|TBD|unknown)\b|[,，;；])/iu.test(s))return ['check',true];
   return [/^(?:公司|企业|company|employer)/iu.test(s)?'company':/^(?:工作地点|location)/iu.test(s)?'location':'title',false];
 }
 if(/^(?:品牌营销|市场营销|市场推广|用户增长|品牌推广|内容运营|市场分析|品牌运营|电商运营|用户研究|营销研究|AI\s*产品|景观设计|园林设计|数据分析|商业分析|市场营销研究|英文运营|软件开发)(?:专员|助理|实习生|研究助理|经理|工程师|分析师|设计师|研究员)$/iu.test(s)||
    /^(?:brand marketing|marketing research|market research|data analysis|user research|landscape design|AI product|brand|marketing|business analysis|product|data|business) (?:intern|specialist|manager|assistant|designer|analyst|researcher|associate)$/iu.test(s))return ['title',false];
 if(/^(?:(?:不要求|无需|无须|不需要)(?:相关)?(?:工作|实习|行业|项目)?经验|(?:工作|相关工作|实习)?经验不限|无工作年限要求|no (?:prior |relevant )?(?:work |industry )?experience (?:is )?(?:required|needed)|(?:work )?experience (?:is )?not required)$/iu.test(s))return ['waived',false];
 if(/^(?:(?:英语|英文|日语|法语|德语|西班牙语)(?:能力|流利|熟练)?(?:优先|加分)|(?:fluent )?(?:english|japanese|german|french|spanish) (?:is )?(?:preferred|a plus))$/iu.test(s))return ['preferred',false];
 if(/^(?:年薪|月薪|日薪|时薪|薪资|薪酬|工资|底薪|salary\b|compensation\b|pay:|(?:GBP|USD|RMB|EUR|HKD)\s*\d)/iu.test(s))return ['pay',false];
 if(/^(?:工作时间|每周|每月出勤|上班时间|实习期|工时|work(?:ing)? hours|schedule:|\d+ days? (?:per|a) week)/iu.test(s))return ['time',false];
 if(/^(?:岗位职责|工作职责|负责|主要职责|responsibilities:|duties:|responsible for )/iu.test(s))return ['duties',false];
 if(/^(?:学历|教育背景|本科|硕士|研究生|博士|大专|education:|bachelor\b|master\b|ph\.?d\b)/iu.test(s))return ['education',false];
 if(/^(?:任职要求|任职资格|岗位要求|requirements:|qualifications:)/iu.test(s))return ['required',false];
 if(/^(?:语言要求|外语要求|language[s]?:)/iu.test(s))return ['language',false];
 if(/^(?:经验要求|工作经验|experience:)/iu.test(s))return ['experience',false];
 if(/(?:[,，、]|不|并非|无需|无须|除外|\b(?:not|neither|without|except|nor|unless)\b)/iu.test(s))return ['check',true];
 const pair=s.match(/^(?:必须(?:掌握)?\s*)?(.{1,32}?)\s*(?:或者|或|\sor\s)\s*(.{1,32}?)\s*(?:至少(?:会|掌握)?一(?:种|项)|必需|必须|二选一| required)$/iu);
 if(pair&&pair[1].toLowerCase()!==pair[2].toLowerCase()&&pair.slice(1).every(t=>explicitChoice.test(t)))return ['either',false];
 if(/或|\bor\b/iu.test(s))return ['alt',true];
 return ['check',true];
}
export function describeClauses(unparsed:string[],lang:'zh'|'en'){
 const items=unparsed.map(quote=>{
  const [tag,review]=identify(quote);
  return {quote,tag,review,label:tags[tag][lang==='zh'?0:1]};
 });
 return {notes:items.filter(x=>!x.review),manual:items.filter(x=>x.review)};
}

// Keep a list governed by a negative, tentative or conditional heading
// together. Do not resume at a blank line, a bullet or a single known word.
export function scopeLines(text:string){
 let hold=false;
 return text.split(/\r\n?|\n|\u2028|\u2029/u).map(raw=>{
  const line=raw.trim();
  const newSection=/^(?:技能|已掌握(?:的)?技能|已具备(?:的)?技能|实际经验|必需条件|加分条件|skills|current skills|verified skills|requirements|preferred skills)\s*[:：]$/iu.test(line);
  const caveat=/不|无须|无需|无经验|从未|计划|学习中|待学|拟学|想学|尚未|暂未|未(?:掌握|使用|会|学习|接触|熟悉|具备)|缺少|例外|除非|如果|视情况|仅当|并非|豁免|限制|\b(?:no|not|never|without|none|neither|plan|planning|planned|lack|missing|learn|learning|wish|except|unless|if|excluded|waived|unfamiliar|future)\b/iu;
  const listTitle=/[:：]\s*$|^(?:[^,，、;；。!?！？()（）]*)(?:如下|以下|技能|清单|列表|未掌握|未接触|需学习|不具备|学习中|skills|requirements|to learn|the following|not used|not familiar with)\s*$/iu;
  if(newSection)hold=false;
  else if(caveat.test(line)&&(listTitle.test(line)||/^(?:以下|这些|下列|skills? |qualifications? |technologies |the following )[^;。；,，()（）]*?(?:不要求|不需要|not required|可豁免)$/iu.test(line)||/^(?:不要求|无需|不需要|未掌握|不会|计划|我不会|no experience with|i have never used|i do not know|not familiar with|skills to learn|not required)\s*[:：]/iu.test(line)))hold=true;
  return {raw,hold};
 });
}
