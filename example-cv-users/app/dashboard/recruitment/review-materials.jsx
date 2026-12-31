'use client';
import {useState}from 'react';
import {confirmBaseline,assertCurrent,examine,suggest,adopt}from '../../../lib/recruitment-review/baseline.mjs';
import {useUnsaved}from '../talent/unsaved';
const label={REQUIRED:'必需',PREFERRED:'加分',OPTIONAL:'可选',NOT_REQUIRED:'明确不要求',UNSPECIFIED:'未说明',PROHIBITED:'禁止',RESPONSIBILITY:'职责',BACKGROUND:'背景',AMBIGUOUS:'待确认'};
const codes={UNVERIFIED_RENDERING:'当前表达未经独立核对，请对照原文或已核对版本',FACT:'事实或原文边界',LOGIC:'组合关系或分组位置',STRENGTH_OR_NEGATION:'强度与否定',WORDING_OR_FACT:'非逐字改写',CONFIRM:'待确认项',MISSING_OR_EXTRA:'项目数量不同',MISSING_CONDITION:'遗漏限制',MISSING_REQUIRED:'遗漏必要条件',CONFLICT:'冲突双方需要说明',NUMBERS:'数字、时间或范围变化',UNSUPPORTED:'可能新增未经确认的事实',OMITTED:'缺少已确认内容',OUT_OF_SCOPE:'超出岗位整理范围',THRESHOLD:'至少数量',CONDITIONAL:'条件前件',MISSING:'缺失信息',NEGATIVE:'否定范围',AND:'同时满足',OR:'任选'};
const describe=xs=>xs.map(k=>codes[k]||label[k]||k).join('、');
export function ReviewMaterials({authority,record,adapter,model,draft,stage,persist,readSaved,serverMode=false}){
 const [proof,setProof]=useState(),[result,setResult]=useState(),[edit,setEdit]=useState(''),[checked,setChecked]=useState(),[verified,setVerified]=useState(false);
 const [checks,mark]=useState(()=>record.conditions.map(()=>false));
 const [checkpoint,save]=useState(readSaved),[undo,remember]=useState(null),[note,tell]=useState(''),[confirm,ask]=useState(false);
 function conditionLabel(index,kind){
  const options=record.groups.flatMap(([op,refs,n],i)=>{
   if(!refs.includes(index)||!['AT_LEAST_N','OR'].includes(op))return [];
   return ['组 '+(i+1)+' 内选项（全组至少 '+(op==='OR'?1:n)+' 项）'];
  });
  return options.length?options.join('、'):label[kind];
 }
 const display=draft||checkpoint?.text||'';
 const dirty=!!draft&&draft!==checkpoint?.text;
 const edited=!!result&&edit!==(draft||checkpoint?.text||result.text);
 useUnsaved(dirty||edited);
 const clear=()=>{setResult(undefined);setEdit('');setProof(undefined);setChecked(undefined);setVerified(false);ask(false);tell('');};
 const [saving,busy]=useState(false);
 const attempt=async fn=>{try{await fn();}catch(e){setChecked(undefined);setVerified(false);ask(false);tell('已停止，请核对当前资料、授权或版本。'+e.message);}};
 function open(){
  const b=confirmBaseline(authority,record.job,record.revision,checks);
  const s=suggest(authority,b,adapter,model);
  setProof(b);setResult(s);setEdit(s.text);setVerified(false);setChecked(undefined);
  tell('已按本次原文与确认字段建立基准。模型结构只作参考。');
 }
 function change(text){setEdit(text);setChecked(undefined);setVerified(false);ask(false);tell('已修改，未保存。请重新核实。');}
 function verify(){
  const r=examine(authority,proof,edit);setChecked(r);setVerified(false);
  tell(r.issues.length?'暂不能采用，请检查 '+describe(r.issues):'请核对原文和每条限定，只有正文会进入未保存草稿。');
 }
 function apply(){
  const next=adopt(authority,checked,edit,verified);
  remember(draft);stage(next.text);ask(false);tell('已采用到本次未保存草稿；尚未保存。');
 }
 const allowed=!saving&&checked&&verified&&!checked.issues.length&&checked.text===edit;
 return <section inert={saving} className="review-materials" data-unsaved={dirty||edited }>
 <h3>1&#12288;企业原文与确认字段</h3>
 <p>下方建议来自固定样例，编辑岗位条件不会重新生成回答。仅核对以下来源。</p>
 {record.rows.map((r,i)=><p key={i}><b>{r.scope==='profile'?'授权合成资料':'历史回答的岗位原文'}</b>&#12288;{r.text}</p>)}
 <fieldset><legend>请逐项核实原文，模型建议尚未参与</legend>
 {record.conditions.map(([n,span,,kind],i)=><label key={i}>
  <input type="checkbox" checked={checks[i]} onChange={e=>{clear();mark(checks.map((v,k)=>i===k?e.target.checked:v));}}/>
  S{String(n).padStart(2,'0')} · {conditionLabel(i,kind)}&#12288;{span}</label>)}
 {record.groups.map(([op,refs,n],i)=><p key={i}>组合 {i+1} · {op==='AT_LEAST_N'?'至少 '+n+' 项':op==='CONDITIONAL'?'如果 → 则':op==='NOT'?'否定':op==='AND'?'全部满足':'至少一项'}&#12288;{refs.map(r=>record.conditions[r]?.[1]??'组合 '+(r-record.conditions.length+1)).join(' / ')}</p>)}
 {record.conflicts.length>0&&<p>存在冲突，保留两种说法并明确待确认。</p>}
 </fieldset>
 <button type="button" disabled={!checks.every(Boolean)} onClick={()=>attempt(open)}>确认基准并查看建议</button>
 {result&&<>
 <h3>2&#12288;原始回答及差异</h3><pre>{result.text}</pre>
 <p>原模型结构待核对&#12288;{describe(result.verdict.issues)||'仍需人工审核'}</p>
 <details><summary>出处及条件对照</summary>
 {proof.context.source.map(s=><div key={s.id}><p>{s.id}&#12288;{s.text}</p>
 <p>确认字段&#12288;{proof.evidence.facts.flatMap((f,i)=>f.source===s.id?[f.span+'（'+conditionLabel(i,f.kind)+'）']:[]).join('、')}</p>
 <p>建议字段&#12288;{result.result.facts.filter(f=>f.source===s.id).map(f=>f.span+'（'+label[f.kind]+'）').join('、')}</p></div>)}</details>
 <label>编辑建议正文<textarea disabled={saving} rows="6" value={edit} onChange={e=>change(e.target.value)}/></label>
 {edit!==result.text&&<div aria-label="修改差异"><del>{result.text}</del><ins>{edit}</ins></div>}
 <div className="s8-row"><button type="button" onClick={()=>change(result.text)}>还原建议</button>
 {record.reviewedRenderings?.map(r=><button type="button" key={r.editorRevision} onClick={()=>change(r.text)}>填入已核对表达</button>)}<button type="button" onClick={()=>attempt(verify)}>重新核实</button>
 <button type="button" onClick={clear}>取消建议</button></div>
 {checked&&!checked.issues.length&&<label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>已亲自核对正文、数字、否定、组合和未确认内容，不采用模型的结构化判定</label>}
 <button type="button" disabled={!allowed} onClick={()=>attempt(apply)}>采用到未保存草稿</button>
 </>}
 <p role="status">{note}</p><h3>3&#12288;{dirty||edited?'有未保存修改':checkpoint?.text?(serverMode?'服务端私人草稿':'已保存本机草稿'):'暂无修改'}</h3>
 <pre data-material-draft>{display||'暂无草稿'}</pre>
 <button type="button" disabled={undo===null} onClick={()=>{stage(undo);remember(null);ask(false);tell('已撤销采用。');}}>撤销采用</button>
 <button type="button" disabled={!dirty||!allowed||draft!==edit} onClick={()=>ask(true)}>{serverMode?'保存服务端草稿':'保存本机草稿'}</button>
 {confirm&&<div><p>只保存这份隔离工作台文案，不修改岗位条件、公开站点或发送邀请。</p>
 <button type="button" disabled={saving} onClick={()=>attempt(async()=>{
  assertCurrent(authority,proof);if(!allowed||draft!==edit)throw Error('RECHECK');
  busy(true);tell('正在保存私人草稿…');try{
  const copy=await persist(adopt(authority,checked,edit,verified),checkpoint?.version??0,checks);
  if(copy?.version!==(checkpoint?.version??0)+1||copy.text!==edit)throw Error('RECEIPT');
  save(copy);stage('');remember(null);ask(false);tell(serverMode?'已保存至隔离服务，尚未发布。':'已保存至本机隔离草稿。');
  }finally{busy(false);}
 })}>确认保存</button><button type="button" onClick={()=>ask(false)}>暂不保存</button></div>}
 </section>;
}

const expects=valid=>(props,key)=>valid(props[key])?null:new TypeError('Invalid material input: '+key);
const callback=expects(x=>typeof x==='function');
export const materialRecord=expects(x=>typeof x?.job==='string'&&typeof x.revision==='string'&&
 ['rows','conditions','groups','conflicts'].every(k=>Array.isArray(x[k]))&&
 (x.reviewedRenderings===undefined||Array.isArray(x.reviewedRenderings)));
ReviewMaterials.propTypes={
 record:materialRecord,stage:callback,persist:callback,readSaved:callback,
 authority:expects(x=>typeof x?.resolve==='function'&&typeof x.membership==='function'),
 adapter:expects(x=>x?.type==='recorded'&&typeof x.read==='function'),
 model:expects(x=>typeof x==='string'),draft:expects(x=>typeof x==='string'),
 serverMode:expects(x=>x===undefined||typeof x==='boolean')
};
