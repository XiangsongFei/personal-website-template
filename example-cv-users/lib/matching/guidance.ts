import {explain} from './explain.ts';
import {empty,valid,type Criteria,type Criterion} from './model.ts';

export function selectedEvidence(spec:Criteria,current:Criteria,fields:Criterion[]){
  if(!valid(spec)||!valid(current)||!Array.isArray(fields)||!fields.length||
    fields.length>5||new Set(fields).size!==fields.length||
    !fields.every(x=>typeof x==='string'&&Object.hasOwn(empty(),x)))return [];
  return explain(spec,current).filter(r=>fields.includes(r.criterion)).map((r,i)=>({
    id:i+1,field:r.criterion,requested:r.requested,
    mode:r.criterion==='skills'&&spec.skillMode==='any'?'any':'all',
    listed:r.state==='listed',
    // No unrelated skills or alternate preferences leave the signed workspace.
    observed:r.state==='listed'?r.observed:[],
    options:r.state==='listed'?['EXAMPLE','BOUNDARY']:['VERIFY','ASK'],
  }));
}
export const guidanceActions={
  EXAMPLE:['列出项已有依据。可补充一个真实场景，说明自己完成了哪一步。','The item is listed. Use a real example to explain your own contribution.'],
  BOUNDARY:['有对应记录。面试时可说明实际使用范围和仍需支持的部分。','There is matching evidence. Explain its scope and where you still need support.'],
  VERIFY:['当前选择的资料不能确认这一项。请先查找实例或记录，没有依据时保留未知。','The selected profile does not establish this. Check for examples or records and leave it unknown if unverified.'],
  ASK:['仍需核实。可询问对方是否接受其他条件或等效经验。','This needs clarification. Ask whether alternatives or equivalent experience are accepted.'],
} as const;
export async function evidenceDigest(rows:ReturnType<typeof selectedEvidence>){
  const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)));
  return Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('');
}
