'use client';
import {useRef,useState} from 'react';
import {useUiLocale} from './ui-locale';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {channels,printContacts,printModel,type Channel,type PrintOptions} from '../../lib/editor/print/model';
import {openSavedPrint} from '../../lib/editor/print/preview';
import type {SavedPreviewSnapshot} from '../../lib/editor/saved-preview';
import {textReviewPath,type TextStatus} from '../../lib/publication/text-review';

type Props=Omit<PrintOptions,'contacts'>&{
  catalog?:import('../../lib/assets/contract').Catalog;scope:string;snapshot:SavedPreviewSnapshot;dirty:boolean;hasSettings:boolean;
};

// Never select an unverified address. A pending draft can contain different
// private links from the last confirmed public revision.
async function defaults(scope:string,snapshot:SavedPreviewSnapshot){
  const response=await fetch(textReviewPath,{cache:'no-store',credentials:'same-origin',redirect:'error',
    headers:{[workspaceScopeHeader]:scope},signal:AbortSignal.timeout(6000)});
  if(!response.ok||response.headers.get(workspaceScopeHeader)!==scope)throw Error('STATUS_UNAVAILABLE');
  const state=await response.json() as TextStatus;
  if(state.siteId!==snapshot.siteId||!state.snapshotId||state.pendingChanges!==false)return [];
  return channels.filter(key=>key==='email'?state.email===true:state.links===true);
}

export function SavedPrint({catalog,scope,snapshot,language,hidden,dirty,hasSettings}:Props){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [phase,setPhase]=useState<'idle'|'checking'|'options'|'printing'>('idle');
  const [problem,setProblem]=useState<'settings'|'changed'|'popup'|'empty'>();
  const [selected,select]=useState<Channel[]>([]);
  const [portrait,setPortrait]=useState(false),[projects,setProjects]=useState(false);
  const hasAvatar=!!catalog?.references.avatar;
  const hasProjects=!!catalog&&!hidden.includes('projects')&&Object.keys(catalog.references).some(k=>k.startsWith('project:'));
  const locked=useRef(false);
  const values=printContacts(snapshot,language);
  const available=channels.filter(key=>values[key]);
  const label=t('打印 / 另存为 PDF','Print / Save as PDF');
  const names={email:t('邮箱','Email'),linkedin:'LinkedIn',github:'GitHub'};
  async function choose(){
    if(locked.current)return;
    setPortrait(false);setProjects(false);
    locked.current=true;setPhase('checking');setProblem(undefined);
    try{
      const choices=hasSettings&&available.length?await defaults(scope,snapshot):[];
      select(available.filter(key=>choices.includes(key)));
    }catch{
      select([]);setProblem('settings');
    }finally{locked.current=false;setPhase('options');}
  }
  function printable(contacts:Channel[]){
    try{printModel(snapshot,{language,hidden,contacts});return true;}
    catch(error){if(error instanceof Error&&error.message==='EMPTY_RESUME')return false;throw error;}
  }
  async function print(){
    if(locked.current)return;
    if(!printable(selected)){setProblem('empty');return;}
    const child=window.open('about:blank','_blank');
    if(!child){setProblem('popup');return;}
    locked.current=true;setPhase('printing');setProblem(undefined);
    try{
      const preview=await openSavedPrint(child,scope,{language,hidden,contacts:selected},snapshot,
        catalog&&((hasAvatar&&portrait)||(hasProjects&&projects))?{catalog,avatar:hasAvatar&&portrait,projects:hasProjects&&projects}:undefined);
      await preview.print();
    }catch{
      child.close();setProblem('changed');
    }finally{locked.current=false;setPhase('options');}
  }
  if(!printable(available))return <span>{t('当前语言下没有可打印的已保存资料。','No saved content to print in this language.')}</span>;
  if(phase==='idle'||phase==='checking')return <button className="site-preview-retry" type="button"
    disabled={phase==='checking'} onClick={choose}>{label}</button>;
  return <div className="saved-print" role="group" aria-label={label}>
    <p>{dirty?t('有未保存的修改。仅打印已保存版本。','Unsaved changes are excluded. Only the saved version will print.'):
      t('仅打印已保存版本。','Only the saved version will print.')}</p>
    {typeof navigator!=='undefined'&&/Version\/[\d.]+.*Safari\//.test(navigator.userAgent)&&
      <p>{t('建议选择 A4 纸张，以获得更稳定的分页效果。','For consistent pagination, select A4 paper.')}</p>}
    {(hasAvatar||hasProjects)&&<>
      <p>{t('仅用于本次 PDF，不改变网站公开设置。','For this PDF only. Website visibility stays unchanged.')}</p>
      {hasAvatar&&<label><input type="checkbox" name="print-avatar" disabled={phase==='printing'} checked={portrait} onChange={e=>setPortrait(e.target.checked)}/>{t('包含头像','Include portrait')}</label>}
      {hasProjects&&<label><input type="checkbox" name="print-projects" disabled={phase==='printing'} checked={projects} onChange={e=>setProjects(e.target.checked)}/>{t('包含项目图片','Include project images')}</label>}
      <button type="button" className="site-preview-retry" disabled={phase==='printing'} onClick={()=>{setPortrait(false);setProjects(false);}}>{t('保持纯文字','Text only')}</button>
    </>}
    {available.length>0&&<p>{t('本次打印包含的联系方式','Contact details for this print only')}</p>}
    {available.map(key=><label key={key}><input type="checkbox" name={'print-'+key} checked={selected.includes(key)}
      disabled={phase==='printing'} onChange={e=>{
        setProblem(undefined);
        select(e.currentTarget.checked?[...selected,key]:selected.filter(k=>k!==key));
      }}/>{names[key]} · {values[key]?.replace(/^mailto:/,'')}</label>)}
    {problem&&<p role="status">{({
      settings:t('无法确认显示设置，联系方式默认不选。','Display settings are unavailable. Contact details start unchecked.'),
      changed:t('暂时无法打印，请重新读取已保存草稿。','Unable to print. Reload your saved draft.'),
      popup:t('请允许浏览器打开打印窗口。','Allow the browser to open the print window.'),
      empty:t('没有选中可打印的内容。','No printable content selected.'),
    })[problem]}</p>}
    <button type="button" className="site-preview-retry" disabled={phase==='printing'} onClick={print}>{label}</button>
    <button type="button" className="site-preview-retry" disabled={phase==='printing'} onClick={()=>setPhase('idle')}>{t('取消','Cancel')}</button>
  </div>;
}
