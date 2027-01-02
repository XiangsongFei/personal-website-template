// Match on a derived string only. Never rewrite the cited sentence.
const predicate=/\b(?:is|are|remains?) (?:a |an )?(?:mandatory |essential )?(?:prerequisites?|requirements?)(?=\s*(?:[.;,!?]|$)|\s+for\b)/iu;
const qualification=/^(?:an? )?(?:(?:academic|technical|professional|relevant|safety|work|prior|industry|valid|current|driving|forklift|commercial|formal|trade|practical|university|college|language) ){0,2}(?:degree|experience|fluency|certification|certificate|diploma|licen[cs]e|training|education|skill|qualification)$/iu;
// Match the whole Chinese assertion. Additional clauses, questions and
// reported predicates stay unresolved even if the isolated fragment is simple.
const zhPredicate=/(?:作为|视为|属于|为|是)(?:硬性|强制性)(?:要求|条件)/u;
const exception=/但可|除非|例外|除外|替代|取代|代替|豁免|视情况|若|如果|是否|并非不|不是不|并非没有|不能不|认为|声称|据说|假设|并不意味着|[?？]/u;
function chineseModal(value){
 if(!/(?:硬性|强制性)(?:要求|条件)/u.test(value)||exception.test(value))return value;
 // Preserve prior explicit waivers and soft-qualification clarifications.
 // Promotion, unlike a waiver, requires a simple affirmative predicate.
 const negative=value.replace(/(?:并非|(?<!除)非|(?:没有|并未|并不|不|未|没)(?:被|再|能|会)?(?:作为|当作|视为|列为|看作|认定为|设为|定为|属于|是))(?:硬性|强制性)(?:要求|条件)/gu,'不要求');
 if(negative!==value)return negative;
 const match=value.trim().match(/^([^，。；！？,.!?;\n]{1,48}?)(?:被视为|作为|视为|属于|为|是)(?:硬性|强制性)(?:要求|条件)[。.！!]?$/u);
 if(!match)return value;
 const subject=match[1].trim();
 const qualificationNoun=/^(?:(?:相关|专业|行业|工作|项目|全日制|实习|有效|操作|管理|实际|开发|设计|研究|现场|过往|本地|同等|执业|大学|本科|硕士|博士|学士|英语|技术)){0,3}(?:经验|学历|经历|资质|资格|资历|证书|资格证书|技能|证件|驾照|普通话|英语|英文|中文|学位|操作证|培训|语言能力|[A-Za-z][A-Za-z0-9+#.]{1,15})$/u;
 if(!qualificationNoun.test(subject))return value;
 return match[1]+'必须';
}
// Limit promotion to complete, explicit clauses; the matching string is
// never persisted as source text. A question or exception is not a rule.
const zhWaiver=/^(?:无(?:相关)?(?:工作年限|学历|工龄|(?:实习|工作|行业|项目)?(?:经验|经历))要求|(?:不限制|不限)(?:相关)?(?:工作年限|学历|工龄|(?:实习|工作|行业|项目)?(?:经验|经历))|(?:相关)?(?:工作年限|学历|工龄|(?:实习|工作|行业|项目)?(?:经验|经历))不限)[。.!！]?$/u;
const choiceWithMinimum=/^[A-Za-z][A-Za-z0-9+#-]{0,25}(?: [A-Z][A-Za-z0-9+#-]{0,12})?\s*或(?:者)?\s*[A-Za-z][A-Za-z0-9+#-]{0,25}(?: [A-Z][A-Za-z0-9+#-]{0,12})?\s*至少\s*(?:1|2|一|两|二)(?:种|门|项|个)[。.!！]?$/u;
function question(value){
 const zhModal=zhPredicate.test(value)||/必须|必需|必备|需要|要求|无需|不必|优先|加分|可选|禁止|不得|须具备|需掌握|不限|至少/u.test(value);
 return (zhModal&&/是否|[?？]|吗[。.]?$/u.test(value))||
  (/[?？]/u.test(value)&&/\b(?:prerequisites?|requirements?|required|mandatory|essential|optional|preferred|must|necessary|needed|compulsory|obligatory|requires?|needs?|prohibited|forbidden|desirable)\b/iu.test(value));
}
export function qualifiedException(value){
 return /\bnot\s+(?:always|necessarily|universally|normally|usually|generally|typically)\s+(?:mandatory|required|essential|necessary|obligatory|compulsory|needed)\b/iu.test(value)||
  (/\b(?:mandatory|required|essential|necessary|obligatory|compulsory|needed|must)\b/iu.test(value)&&/\b(?:unless|except for|except when|except where)\b/iu.test(value));
}
export function unresolvedPredicate(text){
 if(question(text)||qualifiedException(text))return true;
 const normalized=explicitModals(text);
 return predicate.test(normalized)||zhPredicate.test(normalized);
}
export function explicitModals(value) {
 if(question(value))return value;
 if(zhWaiver.test(value.trim()))return '不要求';
 if(choiceWithMinimum.test(value.trim()))return '必须'+value;
 // Consume only a modal with its own head noun. Preserve a second subject.
 return chineseModal(value)
  .replace(/\bnot (?:a|an) (?:required|mandatory|essential|compulsory) (?:skill|tool|language|qualification|criterion|condition|credential|certificate|prerequisite|requirement)\b/giu,'not required')
  .replace(new RegExp(predicate.source,'giu'),(m,i,s)=>{
   // Only unqualified predicates or simple, positive job complements can
   // be normalized. Preserve all other scopes for explicit human review.
   const tail=s.slice(i+m.length).split(/[.!?;\n]/u)[0].trim();
   if(tail&&!/^for (?:this|the|that|both|all) (?:role|job|position|post|placement|roles|jobs|positions)$/iu.test(tail))return m;
   // Recognize complete subjects. Never discard an introductory
   // condition, a denial or a reporting verb before testing the subject.
   const subject=s.slice(0,i).split(/[.!?;\n]/u).at(-1).trim();
   if(/^no\s/iu.test(subject)){
     return qualification.test(subject.slice(3))?'is not required':m;
   }
   if(/^neither\s/iu.test(subject)){
     const choices=subject.slice(8).split(/\s+nor\s+/iu);
     return choices.length>1&&choices.every(x=>qualification.test(x))?'is not required':m;
   }
   return qualification.test(subject)||/^(?:written |spoken |fluent )?(?:English|French|Mandarin|Cantonese|Spanish|Japanese|German|Portuguese)$/iu.test(subject)
     ?'is required':m;
  });
}
export function qualificationMarkers(value) {
 if(question(value))return value;
 return explicitModals(value)
  .replace(/\bnot (?:a must|obligatory|a hard requirement)\b/giu,'not required')
  .replace(/\b(?:is|are|would be) (?:advantageous|a welcome addition|a distinct advantage)\b/giu,'is preferred')
  .replace(/\b(?:is|are) obligatory\b/giu,'is mandatory')
}
