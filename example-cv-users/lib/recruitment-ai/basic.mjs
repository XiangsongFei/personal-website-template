// Postprocess only a successful, authorized extractor response. No transport and no gold data.
// Offsets refer to the UTF-16 input. Preserve every clause, including uncertain context.
const parts=/[^。！？!?;；\n，,]+/gu
const cue=/必须|必需|掌握|熟悉|擅长|要求|会用|至少会|需要|无需|优先|加分|非必需|不强制|\b(?:required?|mandatory|essential|proficiency|optional|preferred|experience|knowledge|either)\b/iu
const duty=/^(?:负责|协助|参与|配合|向|每[天周月季年班日]|定期|按时|日常|处理|整理|维护|跟进|organize |review |coordinate |prepare |update |maintain |attend |daily |weekly |every |support )/iu
function lane(t){
 if(/福利|薪[酬资]|年薪|月薪|餐补|年假|通勤车|\b(?:benefits?|salary|allowance|paid leave)\b/iu.test(t))return 'benefits'
 if(/^(?:公司|本公司|我们(?:是|为|提供|生产)|our (?:company|team|agency|studio)|we )/iu.test(t))return 'company'
 if(/冲突|未说明|待确认|另议|\b(?:unknown|not specified|to be agreed)\b/iu.test(t))return 'unconfirmed'
 if(cue.test(t))return 'qualifications'
 if(duty.test(t))return 'duties'
 return 'background'
}
export function partition(source,pred){
 const buckets={qualifications:[],skills:[],tools:[],duties:[],background:[],company:[],benefits:[],unconfirmed:[]}
 const out=new Map()
 for(const p of pred){
  if(source.slice(p.start,p.end)!==p.text)throw Error('invalid evidence')
  if(['skills','tools','languages'].includes(p.category))out.set(p.start+':'+p.end,{...p})
 }
 for(const m of source.matchAll(parts)){
  const text=m[0].trim();if(!text)continue
  const start=m.index+m[0].indexOf(text),end=start+text.length
  const role=lane(text)
  buckets[role].push({text,start,end})
 }
 for(const p of out.values()){
  const key=p.category==='tools'?'tools':['skills','languages'].includes(p.category)?'skills':'qualifications'
  buckets[key].push(p)
 }
 return {buckets,pred:[...out.values()],reviewOnly:true}
}
