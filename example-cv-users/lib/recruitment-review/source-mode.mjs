// A fresh draft has no authority over any saved job. Only a deliberate
// selection replaces a criterion; arbitrary text is never parsed into a write.
export const fieldsToReplace=['title','roles','skills','cities','type','years'];
export function needsChoice(text){
 return typeof text==='string'&&/(?:^|[。；;!?！？\n])\s*(?:(?:新建(?:一个)?(?:独立)?|新增|新|另一个|换成|换个|替换)(?:岗位|职位)|(?:岗位|职位)(?:名称)?[：:]|改成|改为|换成|(?:(?:switch to |create )?(?:a )?new (?:job|role|position)|job title|replace|change (?:to|the))\b)/iu.test(text);
}
