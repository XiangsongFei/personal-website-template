import {materialRecord} from '../../app/dashboard/recruitment/review-materials';
import {useEffect,useState} from 'react';
const channel=new BroadcastChannel('material-synthetic-v1');
const laneLabels={qualifications:'资格',skills:'技能',languages:'语言',tools:'工具',duties:'职责',background:'背景',company:'企业',benefits:'薪资与福利',location:'地点',type:'类型',unconfirmed:'待确认'};
async function api(cmd){
 const res=await fetch('/demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cmd)});
 const result=await res.json();
 if(!res.ok)throw Error(result);
 return result;
}
export function Remote({record,model,children}){
 const [state,set]=useState(null),[warning,notify]=useState(''),[retry,keep]=useState(null);
 const query={job:record.job,revision:record.revision};
 useEffect(()=>{
  let active=true,seq=0;
  async function read(){
   const call=++seq;
   try{
    const next=await api({job:record.job,revision:record.revision,action:'read'});
    if(!active||call!==seq)return;
    set(prev=>{
     if(prev?.actor===next.actor&&prev.row.version!==next.row.version&&document.querySelector('[data-unsaved=true]')){
      return {...prev,stale:true};
     }
     return next;
    });notify('');
   }catch(e){
    if(!active||call!==seq)return;
    if(e.message==='SIGNED_OUT')set(false);
    else notify('读取失败，保留当前输入。'+e.message);
   }
  }
  read();channel.addEventListener('message',read);window.addEventListener('online',read);
  return ()=>{active=false;channel.removeEventListener('message',read);window.removeEventListener('online',read);};
 },[record.job,record.revision]);
 async function session(action,actor){
  try{await api({action,actor});channel.postMessage('session');location.reload();}
  catch(e){notify('切换失败。'+e.message);}
 }
 if(!state)return <section>{warning|| (state===null?'正在读取…':'已退出隔离助手')}{state===false&&['demo-1','demo-2'].map(actor=>
  <button key={actor} onClick={()=>session('login',actor)}>模拟登录 {actor}</button>)}</section>;
 const {actor,row,lanes,usage}=state;
 async function persist(next,expected,confirmed){
  const command={action:'save',...query,actor,model,expected,text:next.text,confirmed,manual:true,confirmSave:true};
  const cmd=retry&&JSON.stringify(command)===retry.key?retry.cmd:{...command,request:crypto.randomUUID()};
  keep({key:JSON.stringify(command),cmd});
  const copy=await api(cmd);keep(null);set(s=>({...s,row:copy,stale:false}));channel.postMessage('revision');return copy;
 }
 async function simulate(){
  try{
   const usage=await api({...query,actor,action:'simulate',request:crypto.randomUUID()});
   set(s=>({...s,usage}));channel.postMessage('usage');
  }catch(error){notify('模拟回执未完成。'+error.message);}
 }
 return <section>
  <p>{actor} · 服务端草稿 v{row.version}&#12288;<button onClick={()=>session('logout')}>退出隔离助手</button></p>
  <p role="alert">{warning}{state.stale?'其他标签已保存新版本，当前输入已保留。请先复制修改，再刷新核对。':''}</p>
  <OwnJob key={actor} actor={actor}/>
  {lanes&&<details><summary>岗位分栏 · 仅供核对</summary>
   {lanes.error?'暂无法分栏，请按下方原文核实。':Object.entries(lanes.columns).map(([k,items])=>items.length?
    <p key={k}><b>{laneLabels[k]||k}</b>&#12288;{items.map(x=>x.ids.join('/')+' '+x.text+(x.group?(x.group.minimum?'（全组至少 '+x.group.minimum+' 项）':'（组内选项）'):x.review?'（待核对）':'')).join(' · ')}</p>:null)}
  </details>}
  <p data-total>企业模拟用量 {usage.team.settled} · 待核 {usage.team.outstanding} · 剩余 {usage.remaining}&#12288;
   <button onClick={simulate}>模拟一次回执</button></p>
  {children({persist,saved:()=>row,actor,version:row.version})}
 </section>;
}
Remote.propTypes={
 record:materialRecord,
 model:props=>typeof props.model==='string'?null:new TypeError('Missing model'),
 children:props=>typeof props.children==='function'?null:new TypeError('Missing workspace renderer')
};

function OwnJob({actor}){
 const [text,edit]=useState(''),[language,lang]=useState('zh'),[result,show]=useState(null);
 const [version,setVersion]=useState(0),[copy,change]=useState(''),[staged,stage]=useState(false);
 const [note,tell]=useState(''),[busy,lock]=useState(false),[dirty,mark]=useState(false);
 const [ready,enable]=useState(false);
 useEffect(()=>{
  let active=true;
  api({actor,action:'work'}).then(row=>{
   if(!active)return;
   edit(row.source??'');lang(row.language??'zh');setVersion(row.version);
   if(row.version){show(row);change(row.privateDraft);}
   enable(true);
  }).catch(error=>{if(active)tell('读取失败：'+error.message);});
  return ()=>{active=false;};
 },[actor]);
 const reset=()=>{show(null);stage(false);mark(true);tell('原文已修改，未保存。请重新核对。');};
 async function submit(save){
  if(busy||!ready)return;
  if(save&&(!staged||!confirm('仅保存私人草稿，不会修改正式岗位或发送邀请。')))return;
  lock(true);tell(save?'正在保存私人草稿…':'正在核对原文…');
  try{
   const r=await api({actor,action:save?'store':'inspect',source:text,language,edited:copy,revision:result?.revision,
    adopted:staged,confirmed:save,request:crypto.randomUUID(),expected:version});
   if(save&&(r.version!==version+1||r.privateDraft!==copy||r.source!==text||r.language!==language))throw Error('RECEIPT');
   show(r);stage(false);change(save?r.privateDraft:r.suggestion);
   if(save){setVersion(r.version);mark(false);tell('已保存私人岗位草稿，未发布。');channel.postMessage('source');}
   else tell('请逐项核对原句。正文只允许调整段间空行，改动事实请修改原文后再整理。');
  }catch(error){tell(error.message==='STALE'?'版本已更新，请复制本次输入后刷新。':'无法保存或整理，请核对原文。'+error.message);}
  finally{lock(false);}
 }
 return <details data-unsaved={dirty} className="source-lab"><summary>整理自己的虚构岗位 · 私稿 v{version}</summary>
  <p>只处理合成岗位。按原句整理，不调用模型，不使用下方历史回答。</p>
  <fieldset disabled={!ready||busy}><legend>岗位原文</legend>
   <select aria-label="资料语言" value={language} onChange={e=>{lang(e.target.value);reset();}}><option value="zh">中文</option><option value="en">English</option></select>
   <textarea aria-label="虚构岗位原文" style={{width:'100%'}} rows={5} maxLength={4000} value={text} onChange={e=>{edit(e.target.value);reset();}}/>
   <button type="button" disabled={!text.trim()} onClick={()=>submit(false)}>按原文整理</button>
   {result&&<>
    {result.sources.map(s=><p key={s.id}>{s.id} · {s.kind} {s.logic.join(' / ')}&#12288;{s.text}</p>)}
    <textarea aria-label="岗位核对稿" rows={5} style={{width:'100%'}} value={copy} onChange={e=>{change(e.target.value);stage(false);mark(true);tell('核对稿已修改，未保存。请重新核对并采用。');}}/>
    <button type="button" onClick={()=>{stage(!staged);mark(true);tell(staged?'已撤销采用，未保存。':'已采用，尚未保存。');}}>{staged?'撤销岗位采用':'已核对，采用到私稿'}</button>
    <button type="button" disabled={!staged} onClick={()=>submit(true)}>保存私人岗位草稿</button>
   </>}
  </fieldset><p role="status">{note}</p></details>;
}
OwnJob.propTypes={actor:props=>typeof props.actor==='string'?null:new TypeError('Missing actor')};
