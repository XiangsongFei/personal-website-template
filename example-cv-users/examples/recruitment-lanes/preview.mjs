import {groupJob} from '../../lib/recruitment-ai/lanes.mjs';
const demo={membership:()=>({organization:'demo',actor:'synthetic',role:'hr',verified:true,active:true,canDraft:true,stages:[9]})};
const root=document.getElementById('columns'),source=document.getElementById('source');
const add=(p,t,s)=>{const node=document.createElement(t);node.textContent=s;p.append(node);return node;};
const names={qualifications:'条件及资格',skills:'技能',languages:'语言',tools:'工具',duties:'职责',background:'背景',company:'企业介绍',benefits:'薪资与福利',location:'地点',type:'岗位类型',unconfirmed:'待确认'};
const kinds={REQUIRED:'必须',PROHIBITED:'明确禁止',NOT_REQUIRED:'明确不要求',OPTIONAL:'可选',PREFERRED:'优先',RESPONSIBILITY:'工作职责',UNSPECIFIED:'未说明',BACKGROUND:'背景',AMBIGUOUS:'待核对'};
const signals={AND:'同时满足',OR:'任选',AT_LEAST_N:'数量门槛',CONDITIONAL:'条件依赖',NOT:'否定'};
let revision=0;
const clear=()=>{root.replaceChildren();document.getElementById('notes').replaceChildren();};
function run(){
 clear();
 try{
  const result=groupJob(demo,source.value,'zh','demo-'+(++revision));
  for(const s of result.sources)add(document.getElementById('notes'),'p',s.id+'　'+s.text+(s.logic.length?'　〔'+s.logic.map(x=>signals[x]).join(' · ')+'〕':'')+(s.review?' · 需核对作用范围':''));
  for(const [lane,list]of Object.entries(result.columns)){
   if(!list.length)continue;
   const group=add(root,'article','');add(group,'h2',names[lane]);
   for(const r of list){
    const tag=r.group?(r.group.minimum?'组内选项 · 全组至少 '+r.group.minimum+' 项':'条件组内选项，请核对整组'):(kinds[r.kind]??'原文');
    const b=add(group,'button',r.ids.join(' / ')+' · '+tag+'　'+r.text+(r.review?'　待核对':''));
    b.onclick=()=>{source.focus();source.setSelectionRange(r.start,r.end)};
   }
  }
 }catch(error){
  add(root,'p','无法可靠分栏，请检查输入是否包含联系方式、不适用的内容或超过长度限制。原文已保留。');
  if(!['CHECK_JOB','INVALID_JOB','TOO_MANY_ITEMS','CONTEXT','SOURCE'].includes(error.message))throw error;
 }
}
source.oninput=clear;
document.getElementById('run').onclick=run;
document.getElementById('reset').onclick=()=>{source.value='';clear();source.focus()};
run();
