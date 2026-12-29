import {createRoot}from'react-dom/client';
import {useState}from'react';
import {UiLocaleProvider}from'../../app/_components/ui-locale';
import {JobEditor}from'../../app/dashboard/recruitment/hiring';
import {ReviewMaterials}from'../../app/dashboard/recruitment/review-materials';
import {replayAdapter}from'../../lib/recruitment-review/baseline.mjs';
import {fixtures,authority}from'./inputs.mjs';
import '../../app/users.css';
import '../../app/dashboard.css';
import '../../app/dashboard/talent/talent.css';
import '../../app/dashboard/recruitment/careers.css';
import '../../app/dashboard/recruitment/enterprise-workspace/enterprise.css';
import {Remote} from './remote';
const serverMode=document.body.dataset.materialServer==='synthetic';
const records=JSON.parse(document.getElementById('records').textContent);
const trace=JSON.parse(document.getElementById('trace').textContent);
const adapter=replayAdapter(records);
const labels=['数据分析 · 条件提取','园林设计 · 岗位生成','软件开发 · 文案优化','平面设计 · 资料摘要','机械工程 · 面试问题','人力资源 · 邀请草稿','金融分析 · 冲突核对','市场运营 · 数量和前提'];
function App(){
 const [index,select]=useState(0),[model,pick]=useState('gpt-6.2-sol'),[usage,setUsage]=useState(null),[message,note]=useState('');
 const record=fixtures[index],key='example-review-v1/'+record.org+'/'+record.job+'/'+record.revision;
 const saved=()=>JSON.parse(localStorage.getItem(key)||'null');
 function persist(next,expected){
  if(next.job!==record.job||next.revision!==record.revision||(saved()?.version??0)!==expected)throw Error('STALE');
  const row={...next,dirty:false,version:expected+1};
  localStorage.setItem(key,JSON.stringify(row));return saved();
 }
 function switchTo(action){
  if((document.querySelector('[data-editing=true]')||document.querySelector('[data-unsaved=true]'))&&!confirm('切换会丢弃本页未保存的修改，仍要继续吗？'))return;
  action();note('');
 }
 const shell=(criteriaKey)=>({scope:'example-review-only',version:0,paused:false,wake:0,run:async cmd=>{
  if(cmd.op!=='saveJob'||cmd.org!==record.org||cmd.id!==record.job)throw Error('OFFLINE_ONLY');
  localStorage.setItem(criteriaKey,JSON.stringify({title:cmd.title,spec:cmd.spec}));note('岗位条件已保存到本机模拟工作区。');
  return {id:record.job};
 }});
 const item=criteriaKey=>({id:record.job,revision:1,title:labels[index].split(' · ')[0],spec:{roles:[],skills:[],years:null,type:[],cities:[]},...JSON.parse(localStorage.getItem(criteriaKey)||'{}')});
 return <main className="job-hub" style={{maxWidth:900,margin:'auto',padding:18}}>
  <strong>EXAMPLE_CV&#12288;/&#12288;企业工作台 · 隔离体验</strong>
  <p>{serverMode?'本机隔离服务 · 仅供虚构示例。岗位条件保存在浏览器，文案草稿保存在本机服务。无模型请求，不发布、不联系。':'以下均为虚构资料和历史回答。无网络请求。本机草稿只在当前浏览器保存，不发送消息或发布。'}</p>
  <nav className="s8-row"><select aria-label="任务" value={index} onChange={e=>switchTo(()=>select(Number(e.target.value)))}>
   {labels.map((name,i)=><option key={name} value={i}>{name}</option>)}</select>
   <select aria-label="历史模型" value={model} onChange={e=>switchTo(()=>pick(e.target.value))}>
    <option value="gpt-6.2-sol">6.2 Sol</option><option value="gpt-6.3-astra">6.3 Astra</option>
   </select></nav>
  {serverMode?<Remote key={key} record={record} model={model}>{({persist,saved,actor,version})=>{
   const criteria=key+'/'+actor+'/criteria';
   return <JobEditor key={criteria+model} item={item(criteria)} api={shell(criteria)} org={record.org}
    materials={(draft,stage)=><ReviewMaterials key={version} serverMode authority={authority} record={record} adapter={adapter} model={model}
      draft={draft} stage={stage} readSaved={saved} persist={persist}/>}/>;
  }}</Remote>:<>
  <details><summary>查看企业用量模拟</summary><p>独立模拟额度 100 单位，每笔预留 60，确认后计入 12。与历史费用和正式计量无关。</p>
   <div className="s8-row">
   <button onClick={()=>setUsage(trace[0])} disabled={!!usage}>预留 60</button>
   <button disabled={!usage?.hold} onClick={()=>setUsage(trace[1])}>模拟中断</button>
   <button disabled={!usage?.hold} onClick={()=>setUsage(trace[2])}>模拟核对回执</button>
   <button onClick={()=>setUsage(null)}>重置演示</button></div>
   <p data-usage>{usage?.state||'未开始'} · 保留 {usage?.hold||0} · 已计 {usage?.billed||0} · 剩余 {usage?.available??100}</p>
  </details>
  <JobEditor key={key+model} item={item(key+'/criteria')} api={shell(key+'/criteria')} org={record.org}
    materials={(draft,stage)=><ReviewMaterials authority={authority} record={record} adapter={adapter} model={model} draft={draft} stage={stage} readSaved={saved} persist={persist}/>}/>
  </>}
  <p>{message}</p>
 </main>;
}
createRoot(document.getElementById('root')).render(<UiLocaleProvider pageTitle="dashboard"><App/></UiLocaleProvider>);
