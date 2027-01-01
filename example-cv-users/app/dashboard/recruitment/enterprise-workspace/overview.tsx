'use client';
import {useText} from '../../talent/shared';
import {useRead, type API} from '../use-api';
import {canOpen,type Organization,type Panel} from './model';

type Job={id:string;title:string;updated:string;assistant?:boolean};
type Messages={items:{state:string}[];more:boolean};
type Roster={members:unknown[];applications:unknown[]};
export function Overview({team,api,stages,open}:{
 team:Organization;api:API;stages:number[];open:(panel:Panel)=>void
}){
 const t=useText(),{org}=team;
 const showJobs=canOpen('jobs',team,stages);
 const showMail=canOpen('history',team,stages);
 const showRoster=canOpen('members',team,stages);
 // Summary reads are snapshots. Shared identity checks and access refresh stay live.
 const jobs=useRead<Job[]>(api,showJobs?{op:'jobs',org}:null,false,false);
 const mail=useRead<Messages>(api,showMail?{op:'sent',org,page:0}:null,false,false);
 const roster=useRead<Roster>(api,showRoster?{op:'members',org}:null,false,false);
 const list=!jobs.error&&Array.isArray(jobs.data)?jobs.data:undefined;
 const sent=!mail.error&&Array.isArray(mail.data?.items)?mail.data:undefined;
 const people=!roster.error&&Array.isArray(roster.data?.members)&&Array.isArray(roster.data?.applications)?roster.data:undefined;
 const failed=t('暂无法读取','Unavailable'),waiting=t('读取中…','Loading…');
 const count=(v:number|undefined,error?:Error)=>v??(error?failed:waiting);
 return <section className="ecv-enterprise-overview">
   <dl>
    {showJobs&&<div><dt>{t('已保存岗位','Saved jobs')}</dt><dd>{count(list?.length,jobs.error)}</dd></div>}
    {showMail&&<div><dt>{sent?.more?t('本页待回应意向','Pending on this page'):t('待回应意向','Pending requests')}</dt><dd>{count(sent?.items.filter(x=>x.state==='pending').length,mail.error)}</dd></div>}
    {showRoster&&<div><dt>{t('团队成员（含所有者）','Team including owner')}</dt><dd>{count(people?people.members.length+1:undefined,roster.error)}</dd></div>}
    {showRoster&&<div><dt>{t('待处理加入申请','Membership requests')}</dt><dd>{count(people?.applications.length,roster.error)}</dd></div>}
   </dl>
   {(mail.error||jobs.error||roster.error)&&<button onClick={api.resume}>{t('重新读取','Reload')}</button>}
   {showJobs&&<section>
     <h3>{t('最近更新的岗位','Recently updated jobs')}</h3>
     {list?.length===0&&<p>{t('尚未保存岗位。','No saved jobs yet.')}</p>}
     {list?.slice(0,3).map(job=><div key={job.id} className="ecv-enterprise-job">
       <strong>{job.title}</strong>
       <time dateTime={job.updated}>{Number.isFinite(Date.parse(job.updated))?job.updated.slice(0,10):''}</time>
     </div>)}
     {list?.some(j=>j.assistant===true)&&team.role!=='viewer'&&
       <button onClick={()=>open('jobs')}>{t('从已保存岗位进入招聘 AI','Open recruiting AI from saved jobs')}</button>}
   </section>}
   {people&&people.applications.length>0&&<button onClick={()=>open('members')}>{t('处理成员申请','Review membership requests')}</button>}
   {sent?.items.some(x=>x.state==='accepted')&&<button onClick={()=>open('history')}>{t('跟进已接受的意向','Follow up on accepted requests')}</button>}
 </section>;
}
