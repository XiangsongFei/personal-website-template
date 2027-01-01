// A fresh draft has no authority over any saved job. Only a deliberate
// selection replaces a criterion; arbitrary text is never parsed into a write.
export const fieldsToReplace=['title','roles','skills','cities','type','years'];
export function needsChoice(text){
 return typeof text==='string'&&/(?:^|[。；;!?！？\n])\s*(?:新建(?:一个)?岗位|新岗位|另一个岗位|换(?:成|个)岗位|替换岗位|岗位(?:名称)?[：:]|改成|改为|换成|(?:new (?:job|role|position)|job title|replace|change (?:to|the))\b)/iu.test(text);
}
