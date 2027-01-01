'use client';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {DashboardIcon as Icon} from '../../../_components/workspace-frame';
import {useUiLocale} from '../../../_components/ui-locale';
import {useText} from '../../talent/shared';
import {companyGroups} from '../company';
import {VirtualPublisher} from '../company/virtual';
import {MaterialPanel} from '../material-panel';
import {OrganizationRail} from './rail';
import {SiteStatus} from './site-status';
import {discard} from './model';
import type {TestRoom} from './index';

export const MobileRail=createContext<HTMLElement|null>(null);
export const LocationLabel=createContext<HTMLElement|null>(null);
type Panel=keyof typeof companyGroups;
const fields=[
 ['identity','profile','名称、标语与品牌图片','Name, tagline and branding'],
 ['intro','introduction','企业介绍、行业与所在地','Background, industry and location'],
 ['business','skills','主营业务、优势与资质','Activities, strengths and credentials'],
 ['product','tools','产品介绍与服务内容','Product and service descriptions'],
 ['case','projects','项目背景、方案与成果','Context, approach and results'],
 ['team','experience','团队文化与办公环境','Team and work environment'],
 ['contact','contact','企业联系与招聘说明','Business contacts and hiring information']
] as const;
type Page='overview'|'jobs'|'assistants'|Panel;
const keys:Page[]=['overview','jobs','assistants',...Object.keys(companyGroups) as Panel[]];
function destination(hash:string):Page{
 const value=hash.slice(1);
 if(value==='enterprise-publishing')return 'identity';
 if(value==='enterprise-assistants'||value.startsWith('job-'))return 'assistants';
 return keys.find(k=>k===value)??'overview';
}
export function TrialHome({room,scope}:{room:TestRoom;scope:string}){
 const t=useText(),{locale}=useUiLocale();
 const zh=locale==='zh',mobile=useContext(MobileRail),crumb=useContext(LocationLabel);
 const [hash,choose]=useState('');
 const current=useRef('');
 const active=room.state==='test_only',canEdit=active&&room.virtualPublisher===true;
 const desired=destination(hash);
 const page=active&&(desired==='jobs'||desired==='assistants'||canEdit)?desired:'overview';
 const account='/account?workspace=enterprise&lang='+locale;
 const name=room.name.split(' / ')[zh?0:1]?.trim()||room.name;
 const label=(k:Page)=> k==='overview'?t('概览','Overview'):k==='jobs'?t('招聘中心','Recruiting center'):k==='assistants'?t('招聘 AI 助手','Recruiting AI'):companyGroups[k][zh?0:1];
 const mode=room.mode==='simulated'?t('模拟模式 · 不产生模型费用','Simulation · No model charges'):room.mode==='provider'?t('受控模型试点','Controlled model pilot'):t('模式待核实','Mode unavailable');
 useEffect(()=>{
   const update=()=>{
     const next=window.location.hash;
     if(next===current.current)return;
     // Switching panes in the same mounted editor preserves its draft.
     const withinEditor=canEdit&&Object.hasOwn(companyGroups,destination(current.current))&&Object.hasOwn(companyGroups,destination(next));
     if(!withinEditor&&!discard(t)){window.history.replaceState(history.state,'',location.pathname+location.search+current.current);return;}
     current.current=next;
     choose(next);
     window.scrollTo({top:0,behavior:'instant'});
   };
   update();window.addEventListener('hashchange',update);
   return ()=>window.removeEventListener('hashchange',update);
 },[t,canEdit]);
 const navigate=(target:string)=>{
   if(target===current.current)return;
   window.location.hash=target;
 };
 const href=(key:Page)=>'#'+key;
 const group=(icon:string,title:string,children:ReactNode)=><details open className="dashboard-nav-group">
  <summary><Icon kind={icon}/><span>{title}</span><Icon kind="chevron"/></summary>
  <ul>{children}</ul>
 </details>;
 const navItem=(key:Page,title=label(key))=><li key={key}>
  <a className={'dashboard-nav-item'+(page===key?' dashboard-nav-current':'')} aria-current={page===key?'page':undefined} href={href(key)}>{title}</a>
 </li>;
 const navigation=<>
  {group('workspace',t('工作台','Workspace'),<>
    {navItem('overview')}
    {canEdit&&<li><a className="dashboard-nav-item" href="#enterprise-publishing">{t('企业官网','Company website')}</a></li>}
    {active&&navItem('jobs')}
  </>)}
  {canEdit&&group('resume',t('企业资料','Company profile'),fields.map(([key])=>navItem(key)))}
  {active&&group('ai',t('AI 助手','AI assistants'),<>
    {navItem('assistants')}
    {canEdit&&navItem('copy')}
  </>)}
  {canEdit&&group('tools',t('工具与发布','Tools & publishing'),<>
    {navItem('media',t('企业素材库','Company media'))}
    {navItem('versions')}
  </>)}
  {group('settings',t('账户与设置','Account & settings'),<li><a className="dashboard-nav-item" href={account} onClick={e=>{if(!discard(t))e.preventDefault()}}>{t('账户与安全','Account & security')}</a></li>)}
 </>;
 const back=<button type="button" className="dashboard-action dashboard-action-text" onClick={()=>navigate('#overview')}><span aria-hidden="true">←</span> {t('企业概览','Organization overview')}</button>;
 const selected=room.jobs?.find(job=>'#job-'+job.id===hash);
 const jobs=room.jobs??[];
 const jobName=(title:string)=>title.split(' / ')[zh?0:1]?.trim()||title;
 const tools=(k:Page,icon:string,title=label(k))=><li><a href={href(k)}><Icon kind={icon}/><span>{title}</span></a></li>;
 return <>
  <OrganizationRail name={name} compact={mobile&&createPortal(navigation,mobile)}>{navigation}</OrganizationRail>
  {crumb&&createPortal(label(page),crumb)}
  {page==='overview'?<div className="dashboard-main org-home" id="enterprise-room">
   <section className="org-recruitment" aria-labelledby="org-hiring">
    <header><h1 id="org-hiring">{t('招聘中心','Recruiting center')}</h1><span>{name} · {room.role==='owner'?t('所有者','Owner'):room.role==='hr'?t('招聘人员','Recruiter'):t('测试成员','Test member')}</span></header>
    <p>{t('仅限虚构资料测试，不代表企业认证。请勿输入真实个人信息。','Fictional test only. No employer certification. Do not enter real personal data.')}</p>
    {active?<nav aria-label={t('招聘工具','Recruiting tools')}>
     <a href="#jobs" className="dashboard-action dashboard-action-primary">{t('进入招聘中心','Open recruiting center')}</a>
     <a href="#assistants">{label('assistants')}</a>
     <span>{mode} · {t('示例岗位','Sample jobs')} {jobs.length}</span>
    </nav>:<p role="status">{t('测试资格尚未生效或已停止。','Test access is pending or stopped.')}</p>}
   </section>
   {canEdit&&<>
    <section className="dashboard-intro dashboard-overview-intro">
     <div><h2>{t('企业与网站','Company and website')}</h2><p>{t('编辑企业资料，管理企业官网和素材。','Edit company information, manage your website and media.')}</p></div>
     <button type="button" className="dashboard-action" aria-label={t('编辑虚构测试官网','Edit fictional demo site')} onClick={()=>navigate('#identity')}>{t('继续编辑','Continue editing')} <Icon kind="arrow"/></button>
    </section>
    <div className="dashboard-overview-status"><section>
     <div className="dashboard-overview-label"><Icon kind="website"/><div><h2>{t('企业官网','Company website')}</h2>
      <SiteStatus key={scope+room.org} scope={scope} org={room.org}/>
      <p>{t('保存后可预览中英文版本，公开内容以已确认的版本为准。','Preview both languages after saving. Only confirmed content is public.')}</p>
     </div></div>
     <a href="#versions" className="dashboard-action dashboard-action-text">{t('管理企业官网','Manage website')} <Icon kind="arrow"/></a>
    </section></div>
    <section className="dashboard-content"><div className="dashboard-section-heading"><div>
     <h2>{t('企业资料','Company profile')}</h2><p>{t('选择一个栏目继续编辑。','Choose a section to edit.')}</p>
    </div></div>
    <ul className="dashboard-shortcuts">{fields.map(([key,icon,cn,en])=><li key={key}><a href={href(key)}><Icon kind={icon}/><div><h3>{label(key)}</h3><p>{t(cn,en)}</p></div></a></li>)}</ul>
    </section>
   </>}
   {active&&<section className="dashboard-content"><div className="dashboard-section-heading"><h2>{t('常用工具','Tools')}</h2></div>
    <ul className="dashboard-shortcuts dashboard-tool-shortcuts">
     {canEdit&&<li><button type="button" onClick={()=>navigate('#media')}><Icon kind="projects"/>{t('企业素材库','Company media')}</button></li>}
     {tools('assistants','ai')}
     {canEdit&&tools('copy','resume')}
     {canEdit&&<li><button type="button" onClick={()=>navigate('#versions')}><Icon kind="preview"/>{label('versions')}</button></li>}
    </ul>
   </section>}
   <section className="dashboard-account">
    <div className="dashboard-overview-label"><Icon kind="account"/><div><h2>{t('账户与安全','Account & security')}</h2><p>{t('查看登录状态与管理密码。','Check your session and manage your password.')}</p></div></div>
    <a href={account} className="dashboard-action dashboard-action-text">{t('管理账户','Manage account')} <Icon kind="arrow"/></a>
   </section>
  </div>:<div className="s8 matching careers enterprise-frame org-detail">
   {(!Object.hasOwn(companyGroups,page))&&back}
   {page==='jobs'||page==='assistants'?<section id="enterprise-assistants">
    <h1>{label(page)}</h1><p>{mode} · {t('采用建议不会发布岗位或发送邀请。','Adoption never posts jobs or sends invitations.')}</p>
    {!jobs.length&&<p>{t('暂无示例岗位。','No sample jobs.')}</p>}
    {(selected?[selected]:jobs).map(job=><section className="career-panel" key={job.id}>
     <h3>{jobName(job.title)}</h3>
     {page==='jobs'?<a href={'#job-'+job.id}>{t('打开岗位助手与资料助手','Open recruiting assistants')} →</a>:<>
      <MaterialPanel org={room.org} scope={scope} job={job}/>
      {room.card&&<MaterialPanel org={room.org} scope={scope} job={job} card={room.card}/>}
     </>}
    </section>)}
    {selected&&<a href="#assistants">{t('查看全部岗位','See all jobs')}</a>}
   </section>:<VirtualPublisher panel={page} room={room} scope={scope}/>}
  </div>}
 </>;
}
