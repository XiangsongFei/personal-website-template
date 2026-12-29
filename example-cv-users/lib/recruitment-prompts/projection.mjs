// Isolated output experiment. No new terms, no dropping source rows or modifying policy.
export function project(source,items,strict=true){
 const skills=[],review=[],context=[]
 for(const item of items){
  const {category,text,start,end}=item
  if(source.slice(start,end)!==text)throw Error('source mismatch')
  if(!['languages','tools','skills'].includes(category)){context.push(item);continue}
  const phrase=/[，,。：:；;。!?！？]|^(?:负责|配合|负责完成|协助|每天|每周|定期|参与|跟进|日常|协同|coordinate |support |help |attend |prepare |you |our |we )/iu.test(text)
  const atomic=/^(?:[a-z][a-z0-9+#.-]*)(?: [a-z0-9+#.-]+){0,2}$/i.test(text)
  const anchored=/(?:熟练|掌握|技能|熟悉|具备|擅长|使用|了解|会用|优先|必须|能力|经验|require[ds]?|preferred|experience|skills?|proficien\w*)/iu.test(source.slice(Math.max(0,start-18),end+14))
  const uncertain=phrase||(!item.code&&!atomic&&(!anchored||text.length>14))||/^(?:[a-z]+ ){3,}/i.test(text)
  if(strict&&uncertain)review.push(item)
  else skills.push(item)
 }
 return {skills,review,context}
}
