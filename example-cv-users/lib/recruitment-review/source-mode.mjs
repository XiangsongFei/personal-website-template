// A fresh draft has no authority over any saved job. Only a deliberate
// selection replaces a criterion; arbitrary text is never parsed into a write.
export const fieldsToReplace=['title','roles','skills','cities','type','years'];
export function needsChoice(text){
 if(typeof text!=='string')return false;
 // Stop a pasted vacancy before an existing job is included in its sources.
 // This is a choice prompt, never a classifier that silently rewrites a job.
 const lead=text.normalize('NFKC').trimStart().replace(/^[#*\-•\s]+/u,'');
 if(/^(?:(?:我们|公司|本公司|现)?(?:正在)?(?:诚聘|急聘|招聘(?!流程|要求|经验|渠道|工作|计划|周期|人数|预算|信息|来源|团队|进度|活动|条件|时间))|【(?:招聘|诚聘|急聘)】|(?:需要|寻找|招募)(?:一名|一位|一个)|(?:we(?:'re| are) |now )?(?:hiring|looking for (?:a|an)|seeking (?:a|an))\b|(?:position|job)\s*:|role\s*:[^\n.]+[.\n]\s*\S)/iu.test(lead))return true;
 const heading=lead.split(/[，,。;；:：!！\n\r.]/u,1)[0].trim();
 if(!/^(?:负责|协助|对接|配合|支持|指导|跟随|辅导|管理团队|熟悉|要求|需要具备|work with |support |assist |report to )/iu.test(heading)&&
   /^(?:[\p{L}\p{N} +/·&-]{1,38}(?:实习生|助理|工程师|分析师|设计师|专员|经理|研究员|岗位|职位)|[a-z0-9 +/&-]{1,48} (?:intern|assistant|specialist|manager|analyst|engineer|designer|researcher))$/iu.test(heading))return true;
 return /(?:^|[。；;!?！？\n])\s*(?:(?:新建(?:一个)?(?:独立)?|新增|新|另一个|换成|换个|替换)(?:岗位|职位)|(?:岗位|职位)(?:名称)?[：:]|改成|改为|换成|(?:(?:switch to |create )?(?:a )?new (?:job|role|position)|job title|replace|change (?:to|the))\b)/iu.test(text);
}
