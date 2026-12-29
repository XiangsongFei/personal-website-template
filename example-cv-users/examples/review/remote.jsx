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
