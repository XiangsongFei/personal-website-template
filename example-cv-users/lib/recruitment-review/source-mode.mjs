// A fresh draft has no authority over any saved job. Only a deliberate
// selection replaces a criterion; arbitrary text is never parsed into a write.
export const fieldsToReplace=['title','roles','skills','cities','type','years'];
const titleLabel=/^(?:(?:岗位|职位)(?:名称|标题)?|(?:job|role)(?:\s+title)?|position(?:\s+title)?|title)\s*[:：]\s*/iu;
const fieldLabels=[
 ['title',/(?:岗位名称|职位名称|岗位标题|职位标题|job title|role title|position title|job|position|role)\s*[:：]/giu],
 ['skills',/(?:技能(?:要求|条件)?|skills?|technical skills)\s*[:：]/giu],
 ['cities',/(?:工作(?:地点|城市)|地点|城市|work location|location|cities)\s*[:：]/giu],
 ['type',/(?:工作类型|工作方式|工作模式|employment type|job type|work type|work mode)\s*[:：]/giu],
 ['years',/(?:工作年限|经验年限|工作经验|experience|years of experience)\s*[:：]/giu],
 ['roles',/(?:岗位方向|职位方向|role category|role categories)\s*[:：]/giu],
 ['duties',/(?:岗位职责|职位职责|工作职责|职责|工作内容|(?:job|role)\s+responsibilities|responsibilities|duties|job description|岗位描述)\s*[:：]/giu],
 ['requirements',/(?:任职要求|岗位要求|职位要求|招聘条件|qualifications|(?:job\s+)?requirements)\s*[:：]/giu],
 ['other',/(?:薪资|薪酬|福利|工作时间|salary|compensation|benefits|schedule)\s*[:：]/giu]
];
function markedFields(text){
 const value=text.normalize('NFKC');
 return fieldLabels.filter(([,pattern])=>[...value.matchAll(pattern)].some(m=>
  m.index===0||!/\p{L}/u.test(value[m.index-1])||/[\u3400-\u9fff]/u.test(value[m.index]))).map(([field])=>field);
}
function structuralVacancy(text){
 const fields=markedFields(text);
 const heading=text.normalize('NFKC').trimStart().split(/[\r\n]/u,1)[0];
 return (fields.includes('title')&&fields.length>1)||(fields.includes('duties')&&fields.includes('requirements'))||
  (fields.includes('duties')&&(!/^(?:岗位职责|职位职责|工作职责|职责|工作内容|(?:job|role)\s+responsibilities|responsibilities|duties|job description|岗位描述)\s*[:：]/iu.test(heading)))||
  (fields.includes('requirements')&&/[\r\n]/u.test(text)&&!/(?:任职要求|岗位要求|职位要求|招聘条件|qualifications|(?:job\s+)?requirements)\s*[:：]/iu.test(heading));
}
export function replacementTitle(text){
 // Retain exact original characters except an explicit title label.
 return typeof text==='string'?text.trim().replace(titleLabel,'').trim():text;
}
export function needsChoice(text){
 if(typeof text!=='string')return false;
 if(structuralVacancy(text))return true;
 // Stop a pasted vacancy before an existing job is included in its sources.
 // This is a choice prompt, never a classifier that silently rewrites a job.
 const lead=text.normalize('NFKC').trimStart().replace(/^[#*\-•\s]+/u,'');
 if(/^(?:(?:我们|公司|本公司|现)?(?:正在)?(?:诚聘|急聘|招聘(?!流程|要求|经验|渠道|工作|计划|周期|人数|预算|信息|来源|团队|进度|活动|条件|时间))|【(?:招聘|诚聘|急聘)】|(?:需要|寻找|招募)(?:一名|一位|一个)|(?:we(?:'re| are) |now )?(?:hiring|looking for (?:a|an)|seeking (?:a|an))\b|(?:position|job)\s*:|role\s*:[^\n.]+[.\n]\s*\S)/iu.test(lead))return true;
 // A role followed by a requirement is a different vacancy, not a bare
 // skill condition. Require a recognizable occupational head before the
 // verb; ordinary "Python is required" remains a permissible supplement.
 if(!/^(?:负责|协助|对接|配合|支持|指导|跟随|辅导|熟悉|要求|需要具备|work with |support |assist |report to )/iu.test(lead)&&
   /^(?:[\p{L}\p{N} +/·&-]{0,40}(?:实习生|助理|工程师|分析师|设计师|专员|经理|研究员|科学家|开发人员|岗位|职位)\s*(?:必须|需要|需掌握|要求|须具备)|(?:[a-z0-9 +/&.-]{0,48}\s+)?(?:intern|assistant|specialist|manager|analyst|engineer|designer|researcher|developer|scientist|coordinator|consultant|officer)\s+(?:requires?|needs?|must|should|is expected to)\b)/iu.test(lead))return true;
 const heading=lead.split(/[，,。;；:：!！\n\r.]/u,1)[0].trim();
 if(!/^(?:负责|协助|对接|配合|支持|指导|跟随|辅导|管理团队|熟悉|要求|需要具备|work with |support |assist |report to )/iu.test(heading)&&
   /^(?:[\p{L}\p{N} +/·&-]{1,38}(?:实习生|助理|工程师|分析师|设计师|专员|经理|研究员|岗位|职位)|[a-z0-9 +/&-]{1,48} (?:intern|assistant|specialist|manager|analyst|engineer|designer|researcher))$/iu.test(heading))return true;
 return /(?:^|[。；;!?！？\n])\s*(?:(?:新建(?:一个)?(?:独立)?|新增|新|另一个|换成|换个|替换)(?:岗位|职位)|(?:岗位|职位)(?:名称)?[：:]|改成|改为|换成|(?:(?:switch to |create )?(?:a )?new (?:job|role|position)|job title|replace|change (?:to|the))\b)/iu.test(text);
}

// Selecting a single field is not authority to replace several fields at once.
// Keep a plain role/title and explicit one-field phrases compatible. A pasted
// vacancy with clauses must still be handled as a new job, not a field value.
export function selectedSourceNeedsChoice(text,replaceField=''){
 if(typeof text!=='string')return false;
 if(!replaceField)return needsChoice(text);
 const value=text.normalize('NFKC').trim().replace(/[。；;!！?？.]+$/u,'').trim();
 const core=value.replace(/^(?:改成|改为|换成|change to\s+|replace with\s+)/iu,'').trim();
 const roleField=replaceField==='title'||replaceField==='roles';
 const fields=markedFields(core);
 // A label for another field, multiple distinct sections, or a duty section
 // must never be appended to the selected role under a one-field mutation.
 if(fields.some(f=>f!==replaceField&&!(roleField&&f==='title')))return true;
 if(fields.length>1||structuralVacancy(core))return true;
 if(roleField){
  const candidate=replacementTitle(core);
  const sentences=candidate.replace(/\b(?:Sr|Jr|Dr|Asst|Assoc|Mgr|Prof|St|U\.S)\.\s+/giu,' ').replace(/\b[A-Z]\.\s+/g,' ');
  if(!candidate||(!/^(?:招聘专员|招聘助理|招聘经理|招聘顾问|Hiring (?:Manager|Coordinator|Specialist|Assistant|Officer|Consultant|Lead|Partner))$/iu.test(candidate)&&/^[\s]*(?:招聘|诚聘|急聘|需要一名|hiring\b|we\s+(?:are|need)\b|looking for\b|seeking\b|could you\b)/iu.test(candidate))||
   /(?:必须|需要|要求|负责|工作地点|任职条件|优先|不要求|(?:\brequires?|\bneeds?|\bmust|\bis required|\bpreferred|\bresponsibilities|\bduties)\b)/iu.test(candidate)||
   /[，,。；;:：!?！？\r\n]/u.test(candidate)||/\.\s/u.test(sentences)||
   /^(?:新建|新增|另一个|新岗位|新职位|create |new |switch to )/iu.test(candidate))return true;
  // A single plain or explicitly labelled title is intentional. Labels are
  // stripped from the stored title claim but retained in the original brief.
  if(needsChoice(candidate)&&/^(?:改成|改为|换成|change to|replace with)/iu.test(candidate))return true;
  return false;
 }
 return needsChoice(core);
}
