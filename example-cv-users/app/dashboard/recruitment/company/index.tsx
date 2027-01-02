'use client';
import {CompanyRefinement} from './refinement';
import {useCompanyTranslation} from './translation';
import {createPortal} from 'react-dom';
import {DashboardIcon,WorkspacePreviewAction} from '../../../_components/workspace-frame';
import {fieldExample,examplePreview} from './preview';
import {createContext,useContext,useEffect,useEffectEvent,useRef,useState} from 'react';
import {useText} from '../../talent/shared';
import {useUnsaved} from '../../talent/unsaved';
import {useUiLocale} from '../../../_components/ui-locale';
import {emptyCompany,itemFields,itemKinds,newItem,sections,slots,validCompany,
  type CompanyView,type CompanyDoc,type Lang,type Item,type Field,type Template} from '../../../../lib/company/model';
import {companyHtml} from '../../../../lib/company/template';
import {companyImage} from './media';
import {SectionPreview} from './section-preview';
import './site.css';

export const PreviewTarget=createContext<HTMLElement|null>(null);
type Props={initialPanel?:Panel;workspaceNavigation?:boolean;virtual?:boolean;scope:string;org:string;writable:boolean;page?:number};
type Advice={field:Field;lang:Lang;suggestion:string;source:string};
type State=CompanyView&{advice?:Advice;translation?:{mode:'provider'|'synthetic';epoch:number;sampleOnly?:boolean};refinement?:{mode:'provider';epoch:number;sampleOnly:true;used:number;cap:number;status?:string}};
export const companyGroups={
  identity:['企业名片','Identity'],intro:['企业简介','About'],business:['业务与优势','Business'],
  product:['产品与服务','Products'],case:['客户案例','Case studies'],team:['团队与文化','Culture'],
  contact:['联系与招聘','Contact & jobs'],media:['素材与授权','Media'],copy:['文案助手','Writing assistant'],
  versions:['版本与发布','Publishing']
} as const;
type Panel=keyof typeof companyGroups;
const tasks={tagline:['标语','Tagline'],about:['简介','About'],strengths:['优势','Strengths'],product:['业务介绍','Business'],
  culture:['文化','Culture'],careers:['招聘介绍','Careers'],translate:['对照译稿','Bilingual copy']} as const;
const nextLang=(lang:Lang)=>lang==='zh'?'en':'zh';
const examples={
  name:['客户可见的名称','Name used on the company site'],
  intro:['一句话说明服务对象与解决的问题','Who was this for and what did it solve?'],
  detail:['介绍交付内容、适用场景与服务边界','Describe deliverables, use cases and scope'],
  background:['说明项目缘起，隐去不宜公开的客户资料','Describe the project context without private client details'],
  need:['客户最希望解决的问题','What did the client need?'],
  solution:['团队采用的方法与交付过程','How did your team deliver the solution?'],
  outcome:['仅填写已核实并可公开的成果','Include only verified outcomes cleared for publication']
} as const;
const descriptions={
  business:['先介绍企业与主营业务，再展示产品和案例。','Lead with the company and its services, followed by products and case studies.'],
  studio:['先展示作品与案例，再介绍创作团队。','Lead with project work, then introduce the people behind it.'],
  careers:['突出团队文化、办公环境与公开岗位。','Highlight culture, the workplace and published roles.']
} as const;
const names={logo:['企业标志','Logo'],cover:['首页主图','Cover image'],office:['办公环境图片','Office image'],teamImage:['团队图片','Team image']} as const;
type Slot=keyof typeof names;
export function CompanyEditor(props:Props){
  return <Workspace key={props.scope+'-'+props.org} {...props}/>;
}

function Workspace({scope,org,writable,page=0,virtual=false,initialPanel='identity',workspaceNavigation=false}:Props){
  const t=useText(),locale=useUiLocale().locale;
  const tr=(label:readonly[string,string])=>t(label[0],label[1]);
  const [state,set]=useState<State>(),[draft,edit]=useState(emptyCompany),[localPanel,setLocalPanel]=useState<Panel>(initialPanel);
  const panel=workspaceNavigation?initialPanel:localPanel;
  const header=useContext(PreviewTarget);
  const [examplesVisible,toggleExamples]=useState(true);
  const [dialogView,setDialogView]=useState<'saved'|'current'|null>(null);
  const savedView=dialogView==='saved';
  const modal=useRef<HTMLDialogElement>(null);
  const [view,setView]=useState({panel,preview:false});
  if(view.panel!==panel)setView({panel,preview:false});
  const [focusItem,locate]=useState('');
  if(view.panel!==panel&&focusItem)locate('');
  const formBody=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(formBody.current)formBody.current.scrollTop=0;
  },[panel]);
  const [language,select]=useState<Lang>(locale),[previewLocale,setPreviewLocale]=useState<Lang>(locale);
  // Publication scope is always enforced on the publishing panel.
  const preview=panel==='versions';
  const [note,tell]=useState(''),[error,report]=useState(''),[busy,lock]=useState('');
  const [contact,acceptContact]=useState(false),[team,acceptTeam]=useState(false),[approve,accept]=useState(false);
  const [advice,review]=useState<Advice>(),[field,focus]=useState<Field>('introduction');
  const [uploaded,offer]=useState(''),[destination,pick]=useState('');
  const [missing,failed]=useState<string[]>([]),[attempt,retry]=useState(0);
  const [assets,showAssets]=useState<Record<string,string>>({});
  const active=useRef<AbortController|null>(null),ticket=useRef({key:'',request:''});
  const dirty=!!state&&JSON.stringify(state.draft)!==JSON.stringify(draft);
  const canEdit=!!state?.allowed&&writable;
  const canRelease=canEdit&&!!state?.publishable;
  const selected=slots(draft);
  useUnsaved(dirty||!!busy);
  async function api(cmd:Record<string,unknown>,signal:AbortSignal){
    const response=await fetch('/api/recruitment',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json','X-Workspace-Draft-Scope':scope,'X-Company-Site':'v1'},
      body:JSON.stringify({op:'companySite',org,page,...cmd}),signal:AbortSignal.any([signal,AbortSignal.timeout(16000)])});
    if(response.status===403||response.status===401||response.status===404)throw Error('CLOSED');
    if(response.status===409)throw Error('STALE');
    if(response.status===429)throw Error('CAP');
    if(!response.ok)throw Error('INVALID');
    return response.json();
  }
  const translation=useCompanyTranslation(canEdit?state?.translation:undefined,
    JSON.stringify([panel,locale,language,previewLocale,view.preview,dialogView,busy]),locale,api,state?.draft,state?.version??0,draft,change,panel);
  function reset(){
    translation.clear();
    accept(false);acceptContact(false);acceptTeam(false);review(undefined);tell('');report('');
  }
  function change(next:CompanyDoc){
    if(!canEdit||busy)return;
    reset();edit(next);
  }
  function discard(){return !dirty||window.confirm(t('丢弃未保存的官网修改？','Discard unsaved website edits?'));}
  function alertProblem(e:unknown){
    const code=e instanceof Error?e.message:'';
    if(code==='CLOSED'){setDialogView(null);set(undefined);edit(emptyCompany());showAssets({});review(undefined);}
    report(code==='CLOSED'?t('官网未启用或权限已变更。','Website unavailable or access changed.'):
      code==='STALE'?t('其他成员已更新，请复制修改后重新读取。','The website changed. Copy your edits before reloading.'):
      code==='CAP'?t('企业素材库已满。','Your company library is full.'):
      code==='BAD_IMAGE'?t('请选择 15 MiB 以内的 JPG、PNG 或 WebP 图片。','Choose a JPG, PNG or WebP up to 15 MiB.'):
      t('操作未确认，请检查输入或重新读取。','Action unconfirmed. Check the input or reload.'));
  }
  async function send(action:string,extra:Record<string,unknown>={},file?:File,target?:'logo'|'cover'|Item){
    if(active.current||action==='load'&&!discard())return;
    const controller=new AbortController();active.current=controller;lock(action);report('');tell('');
    try{
      const data=file?{name:file.name,image:await companyImage(file)}:extra;
      const cmd={action,expected:state?.version??0,...data};
      const key=JSON.stringify(cmd);
      if(key!==ticket.current.key)ticket.current={key,request:crypto.randomUUID()};
      const result=await api({...cmd,request:ticket.current.request},controller.signal) as State;
      if(active.current!==controller)return;
      if(!validCompany(result.draft)||!Number.isSafeInteger(result.version)||
          (!['load','assist'].includes(action)&&result.version!==cmd.expected+1))throw Error('RECEIPT');
      ticket.current={key:'',request:''};reset();set(result);
      if(action==='upload'){
        const added=result.assets.filter(a=>!state?.assets.some(old=>old.id===a.id));
        const asset=added.length===1?added[0].id:'';
        offer(target?'':asset);pick('');
        if(target){
          if(!asset)throw Error('RECEIPT');
          // The upload only writes the private library. The proposed slot is
          // part of the local draft until its owner explicitly saves it.
          if(typeof target==='string')edit({...draft,[target]:asset});
          else edit({...draft,items:draft.items.map(item=>item.id===target.id?{...item,image:asset}:item)});
        }else if(!dirty)edit(result.draft);
      }else{
        if(action==='load'||action==='restore'){offer('');pick('');}
        if(!dirty||action!=='assist')edit(result.draft);
      }
      review(result.advice);
      const messages:Record<string,string>={
        save:t('企业草稿已保存，尚未发布。','Draft saved. Not published.'),
        upload:t('已保存为企业私有素材。请在栏目中选择。','Private company image saved. Select it in a section.'),
        grant:t('授权已记录，需主动发布。','Consent saved. Publish to display it.'),
        revoke:t('已撤销图片展示。','Image permission withdrawn.'),
        restore:t('已恢复为新草稿，未重新发布。','Restored as a draft. Not republished.'),
        review:t('已提交当前版本，等待发布人确认。','Current version submitted for approval.'),
        publish:t('已生成发布回执，外部访问还需站点开通。','Publication recorded. Visitor access requires activation.'),
        release:t('网址已进入恢复期，官网不再公开。','Address held for recovery. Website no longer public.'),
        cancel:t('已恢复持有，需重新授权后主动发布。','Address retained. Grant permissions and republish when ready.'),
        withdraw:t('已撤回，保留网址、草稿与历史。','Withdrawn. Address, draft and history retained.')
      };
      tell(messages[action]??'');
    }catch(e){if(!controller.signal.aborted)alertProblem(e);}
    finally{if(active.current===controller){active.current=null;lock('');}}
  }
  const initial=useEffectEvent(()=>send('load'));
  useEffect(()=>{
    let live=true;queueMicrotask(()=>{if(live)void initial();});
    return ()=>{live=false;active.current?.abort();active.current=null;};
  },[]);
  const requestedImages=new Set(selected.values());
  if(savedView&&state)for(const id of slots(state.draft).values())requestedImages.add(id);
  const previewImages=useEffectEvent(async(signal:AbortSignal)=>{
    if(!state)return;
    const unavailable:string[]=[];
    for(const id of requestedImages){
      if(signal.aborted)return;
      if(assets[id])continue;
      if(!state.assets.some(f=>f.id===id)){unavailable.push(id);continue;}
      try{
        const value=await api({action:'asset',id},signal) as {image:string};
        if(signal.aborted)return;
        showAssets(old=>({...old,[id]:'data:image/png;base64,'+value.image}));
      }catch(e){
        if(signal.aborted)return;
        if(e instanceof Error&&e.message==='CLOSED'){alertProblem(e);return;}
        unavailable.push(id);
      }
    }
    if(!signal.aborted)failed(unavailable);
  });
  const imageKeys=[...requestedImages].join(',');
  useEffect(()=>{
    const c=new AbortController();
    queueMicrotask(()=>{if(!c.signal.aborted)void previewImages(c.signal);});
    return ()=>c.abort();
  },[state,imageKeys,attempt]);
  if(!state)return <div className="ecv-company"><p role={error?'alert':'status'}>{error||t('正在读取企业官网…','Opening company website…')}</p>
    {error&&<button type="button" onClick={()=>void send('load')}>{t('重新读取','Reload')}</button>}</div>;
  const lang=language,d=draft[previewLocale];
  const images=new Map<string,string>();
  for(const [slot,id]of selected)if(assets[id]&&(!preview||state.grants[slot]===id))images.set(slot,assets[id]);
  const options={lang:previewLocale,images,virtual,contact:!preview||contact,team:!preview||team};
  const displayHints=workspaceNavigation&&examplesVisible&&!preview;
  const doc=displayHints?examplePreview(draft,options):companyHtml(draft,options);
  const firstItem=draft.items.find(x=>x.type===panel&&x.visible&&(displayHints||x[previewLocale].name.trim()));
  const currentItem=draft.items.find(x=>x.id===focusItem&&x.type===panel&&x.visible&&(displayHints||x[previewLocale].name.trim()))??firstItem;
  const sectionIds:Partial<Record<Panel,string[]>>={
    intro:['about','history'],team:['culture','team','office'],business:['business','strengths','credentials'],
    contact:['contact','join'],case:['case'],product:['product'],
  };
  // Resolve the actual editor document, never the publishing consent checkbox.
  const anchor=currentItem?'i-'+currentItem.id:
    sectionIds[panel]?.find(id=>doc.includes('<section id="'+id+'">'))??'top';
  function savedDocument(value:CompanyDoc){
    const media=new Map<string,string>();
    for(const [slot,id] of slots(value))if(assets[id])media.set(slot,assets[id]);
    return companyHtml(value,{lang:previewLocale,images:media,virtual,contact:true,team:true});
  }
  function openPreview(saved:boolean){
    setDialogView(saved?'saved':'current');
    modal.current?.showModal();
  }
  const switchLanguage=<button className="dashboard-action dashboard-action-text" type="button" aria-label={t('切换预览语言','Switch preview language')}
    onClick={()=>setPreviewLocale(nextLang(previewLocale))}>{previewLocale==='zh'?'EN':'中文'}</button>;
  const update=(entry:Item)=>change({...draft,items:draft.items.map(x=>x.id===entry.id?entry:x)});
  // Pair the existing records by stable field, never by which preview is open.
  function pair(key:string,label:string,hints:readonly[string,string],limit:number,
    values:Record<Lang,string>,write:(language:Lang,value:string)=>void,item:string|null=null){
    const compact=limit<=240&&(!workspaceNavigation||key!=='tagline');
    return <div role="group" aria-label={label} className="ecv-pair" key={key} data-field={key} data-kind={compact?'short':'long'}>
      <div className="ecv-field-caption">{label}</div>
      <div className="ecv-pair-values">
        {(['zh','en'] as const).map((code,index)=>{
          const caption=code==='zh'?'中文':'English';
          const hint=translation.bind(key,item,code);
          const inputProps={...hint.input,lang:code==='zh'?'zh-CN':'en','aria-label':label+' · '+caption,placeholder:hint.suggestion??(!workspaceNavigation?hints[index]:examplesVisible?(panel==='product'||panel==='case'?undefined:fieldExample(key as Field,code))??hints[index]:''),
            value:values[code],maxLength:limit,onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
              write(code,e.target.value);translation.edited(key,item,code,e.target.value);
            }};
          const control=<label key={code}><span lang={inputProps.lang}>{caption}</span>
            {compact?<input {...inputProps}/>:<textarea {...inputProps} rows={panel==='intro'&&key==='introduction'?4:3}/>}
            {!compact&&<small className="ecv-count">{values[code].length.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}</small>}
          </label>;
          return state?.translation?<div key={code}>{control}{hint.chip}</div>:control;
        })}
      </div>
    </div>;
  }
  function text(key:Field,hints:readonly[string,string],short=false){
    return pair(key,tr(sections[key]),hints,short?(key==='tagline'?240:120):1800,
      {zh:draft.zh[key],en:draft.en[key]},
      (code,value)=>change({...draft,[code]:{...draft[code],[key]:value}}));
  }
  function attachUploaded(){
    if(!uploaded||!destination||!state?.assets.some(asset=>asset.id===uploaded))return;
    if(destination==='logo'||destination==='cover'||destination==='office'||!virtual&&destination==='teamImage'){
      change({...draft,[destination]:uploaded});
    }else{
      const item=draft.items.find(x=>x.id===destination);
      if(!item)return;
      update({...item,image:uploaded});
    }
    offer('');pick('');
  }
  function media(slot:Slot|Item){
    const selected=typeof slot==='string'?draft[slot]??'':slot.image;
    return <label>{typeof slot==='string'?tr(names[slot]):t('展示图片','Image')}
      <select value={selected} onChange={e=>{
        if(slot==='teamImage'&&!e.target.value){
          const next={...draft};delete next.teamImage;change(next);
        }else if(typeof slot==='string')change({...draft,[slot]:e.target.value});
        else update({...slot,image:e.target.value});
      }}>
        <option value="">{t('不使用图片','No image')}</option>
        {state!.assets.map(f=><option key={f.id} value={f.id}>{f.name} · {Math.ceil(f.size/1024)} KiB · {f.id.slice(0,5)}</option>)}
      </select></label>;
  }
  function uploadHere(target:'logo'|'cover'|Item){
    if(!workspaceNavigation||!canEdit)return null;
    const logo=target==='logo';
    const caption=logo?t('上传企业 Logo','Upload company logo'):target==='cover'?t('上传首页主图','Upload cover'):
      target.type==='case'?t('上传案例图片','Upload case image'):t('上传产品图片','Upload product image');
    return <div className="ecv-direct">
      <label>
        <input type="file" aria-label={caption} accept="image/png,image/jpeg,image/webp" disabled={!!busy}
          onChange={event=>{
            const file=event.target.files?.[0];
            event.target.value='';
            if(file)void send('upload',{},file,target);
          }}/>
        <span>{caption}</span>
      </label>
      {typeof target!=='string'&&<small>{t('PNG、JPG、WebP · 至多 15 MiB · 企业私有','PNG, JPG, WebP · up to 15 MiB · private')}</small>}
    </div>;
  }
  function items(type:Item['type']){
    const rows=draft.items.filter(x=>x.type===type);
    return <>
      {!rows.length&&<p>{type==='product'?t('还没有产品或服务。添加一项，介绍它能解决的问题。','Add a product or service and the problem it solves.'):t('添加经客户同意展示的案例。','Add a case study approved for publication.')}</p>}
      {rows.map((entry,i)=>{
        const langCopy=entry[locale];
        function move(step:number){
          const all=[...draft.items],index=all.indexOf(entry),to=all.indexOf(rows[i+step]);
          if(index===-1||to===-1)return;
          [all[index],all[to]]=[all[to],all[index]];change({...draft,items:all});
        }
        const keys:(keyof typeof itemFields)[]=type==='case'?['name','intro','background','need','solution','outcome']:['name','intro','detail'];
        return <details key={entry.id} open={i===0} className="ecv-editor-item"
          onFocusCapture={()=>locate(entry.id)} onToggle={event=>{if(event.currentTarget.open)locate(entry.id);}}>
          <summary>{i+1} · {langCopy.name||entry[nextLang(locale)].name||tr(itemKinds[type])}</summary>
          {keys.map(k=>pair(k,tr(itemFields[k]),examples[k],k==='name'?120:1800,
            {zh:entry.zh[k],en:entry.en[k]},
            (code,value)=>update({...entry,[code]:{...entry[code],[k]:value}}),entry.id))}
          <label>{t('详情链接（HTTPS）','Details link (HTTPS)')}<input type="url" placeholder="https://" value={entry.link} maxLength={600} onChange={e=>update({...entry,link:e.target.value})}/></label>
          {media(entry)}
          {uploadHere(entry)}
          {type==='product'&&<label>{t('关联案例','Related case')}
            <select value={entry.related} onChange={e=>update({...entry,related:e.target.value})}>
              <option value="">{t('无','None')}</option>
              {draft.items.filter(x=>x.type==='case').map(x=><option key={x.id} value={x.id}>{x[locale].name||x[nextLang(locale)].name||x.id.slice(0,6)}</option>)}
            </select></label>}
          <label><input type="checkbox" checked={entry.visible} onChange={e=>update({...entry,visible:e.target.checked})}/>{t('展示此项','Show this item')}</label>
          <div className="ecv-tools"><button type="button" disabled={!i} onClick={()=>move(-1)}>{t('上移','Move up')}</button>
            <button type="button" disabled={i+1===rows.length} onClick={()=>move(1)}>{t('下移','Move down')}</button>
            <button type="button" onClick={()=>{
              if(window.confirm(t('移除这项内容？','Remove this item?')))change({...draft,items:draft.items.filter(x=>x!==entry).map(x=>x.related===entry.id?{...x,related:''}:x)});
            }}>{t('删除','Remove')}</button></div>
        </details>;
      })}
      <button type="button" disabled={draft.items.length>=48} onClick={()=>change({...draft,items:[...draft.items,newItem(type)]})}>
        {type==='case'?t('新增案例','Add case study'):t('新增产品或服务','Add product or service')}</button>
    </>;
  }
  function consent(slot:string,asset:string){
    const yes=state!.grants[slot]===asset;
    const item=draft.items.find(x=>x.id===slot);
    const label=item?(item[locale].name||tr(itemKinds[item.type])):tr(names[slot as Slot]);
    return <div key={slot} className="ecv-consent">
      <b>{label}</b>
      <small>{state!.assets.find(x=>x.id===asset)?.name} · {yes?t('已授权','Approved'):t('仅企业内部','Private')}</small>
      <button type="button" disabled={dirty||!canRelease} onClick={()=>{
        if(window.confirm(yes?t('立即停止新访客读取此图？','Stop serving this image?'):t('允许下一次主动发布时展示此图？','Allow this image on the next publication?')))
          void send(yes?'revoke':'grant',{slot,asset,confirm:true});
      }}>{yes?t('撤销公开授权','Revoke permission'):t('允许公开此图','Allow publication')}</button>
    </div>;
  }
  const labels:Record<string,readonly[string,string]>={save:['保存','Save'],upload:['上传','Upload'],review:['提交审核','Submit'],publish:['发布','Publish'],withdraw:['撤回','Withdraw'],restore:['恢复','Restore'],release:['释放网址','Release address'],cancel:['取消释放','Cancel release'],grant:['授权','Approve'],revoke:['撤权','Revoke']};
  const message=<p className="ecv-message" role={error?'alert':'status'}>{error||(busy?t('正在处理…','Working…'):dirty?
      validCompany(draft)?t('有未保存的官网修改','Unsaved website edits'):t('请检查 HTTPS 链接与内容长度。','Check HTTPS links and content size.'):
      note||(canEdit?t('暂无修改','No changes'):t('当前成员只读。','Read-only for this member.')))}</p>;
  const controls=<div className="ecv-tools ecv-save-tools">
        {(!workspaceNavigation||!!error||panel==='versions')&&<button type="button" disabled={!!busy} onClick={()=>void send('load')}>{t('刷新','Reload')}</button>}
        {canEdit&&<>
          <button type="button" disabled={!!busy||!dirty} onClick={()=>{if(discard()){edit(state.draft);reset();}}}>{workspaceNavigation?t('撤销修改','Undo changes'):t('取消修改','Discard edits')}</button>
          <button type="button" className="s8-primary" disabled={!!busy||!dirty||!validCompany(draft)}
            onClick={()=>void send('save',{draft})}>{t('保存草稿','Save draft')}</button>
        </>}
  </div>;
  const viewOnly=view.panel===panel&&view.preview;
  return <div className="ecv-company" data-workspace-editor={workspaceNavigation||undefined} data-editing={dirty||!!busy}>
    {workspaceNavigation&&header&&createPortal(<WorkspacePreviewAction label={t('完整预览','Full preview')} open={()=>openPreview(false)}/>,header)}
    <div className="ecv-site-bar">
      {workspaceNavigation?<h1>{tr(companyGroups[panel])}</h1>:<div><h2>{t('企业官网','Company website')}</h2>
        <small>{state.slug} · v{state.version} · {state.published?t('有已发布版本','Published version'):t('未发布','Not published')}</small></div>}
      <div className="ecv-tools">
        {translation.control}
        {!workspaceNavigation&&controls}
        {workspaceNavigation&&<div className="ecv-view editor-switch" role="group" aria-label={t('工作区视图','Workspace view')}>
          <button type="button" className="dashboard-action dashboard-action-text" data-view-option="edit" aria-pressed={!viewOnly} onClick={()=>setView({panel,preview:false})}>{t('编辑','Edit')}</button>
          <button type="button" className="dashboard-action dashboard-action-text" data-view-option="preview" aria-pressed={viewOnly} onClick={()=>setView({panel,preview:true})}>{t('预览','Preview')}</button>
        </div>}
      </div>
    </div>
    {translation.message}
    {!workspaceNavigation&&message}
    <div className="ecv-columns" data-view={viewOnly?'preview':'edit'}>
      {!workspaceNavigation&&<div className="ecv-sections" aria-label={t('官网栏目','Website sections')} role="group">
        {(Object.keys(companyGroups) as Panel[]).map(key=><button key={key} type="button" aria-pressed={panel===key} onClick={()=>setLocalPanel(key)}>{tr(companyGroups[key])}</button>)}
      </div>}
      <div className="ecv-fields" role="region" aria-label={tr(companyGroups[panel])}>
        <div className="ecv-fields-body" ref={formBody}>
        {!workspaceNavigation&&<h3>{tr(companyGroups[panel])}</h3>}
        {virtual&&<p className="company-trial-notice">{t('独立虚构网站，仅可使用演示资料。禁止真实招聘。','Standalone fictional website. Use sample material only. No recruiting.')}</p>}
        <fieldset disabled={!canEdit||!!busy}>
          {panel==='identity'&&<>
            <div className="ecv-brand-row">
              {workspaceNavigation&&<span className="ecv-brand-mark" aria-hidden="true">
                {draft.logo&&assets[draft.logo]?<span className="ecv-logo-image" style={{backgroundImage:`url("${assets[draft.logo]}")`}}/>:
                  Array.from(d.name.trim()).slice(0,2).join('').toUpperCase()||<DashboardIcon kind="website"/>}
              </span>}
              <div>{media('logo')}{uploadHere('logo')}</div>
            </div>
            {media('cover')}{uploadHere('cover')}
            <small>{workspaceNavigation?t('标志和主图支持 PNG、JPG、WebP，每张至多 15 MiB。上传至企业素材库后仍需保存关联，公开需单独授权。','Logo and cover use PNG, JPG or WebP up to 15 MiB each. Save the association after upload. Publication requires separate permission.'):t('请在素材与授权中上传企业专属图片。','Upload company assets in Media.')}</small>
            {workspaceNavigation&&<h3>{t('基本资料','Basic information')}</h3>}
            {text('name',['填写对外使用的企业名称','Public company name'],true)}
            {text('tagline',['用一句话说清企业提供的价值','What does the company do?'],true)}
            {workspaceNavigation&&<h3>{t('网站设置','Website settings')}</h3>}
            <label>{t('展示样式','Template')}
              <select value={draft.template} onChange={e=>change({...draft,template:e.target.value as Template})}>
                <option value="business">Business</option>
                <option value="studio">Studio</option>
                <option value="careers">Careers</option>
              </select></label>
            <small>{virtual&&draft.template==='careers'?t('虚构站仅展示文化和办公环境，不开放招聘。','The demo shows culture and the workplace only. Recruiting is disabled.'):tr(descriptions[draft.template])}</small>
          </>}
          {panel==='intro'&&<>
            {text('introduction',['服务哪些客户，解决什么问题？','Who do you serve and how?'])}
            {text('founded',['填写实际成立年份','Year founded'],true)}
            {text('location',['所在城市或地区','City or region'],true)}
            {text('industry',['企业所属行业','Industry'],true)}
            {text('history',['按年份介绍发展历程','Key milestones by year'])}
          </>}
          {panel==='business'&&<>
            {text('business',['核心业务和服务范围','Core activities and services'])}
            {text('strengths',['仅填写可以核实的优势','Verifiable strengths'])}
            {text('credentials',['列出已获得的资质和荣誉','Documented awards and qualifications'])}
          </>}
          {(panel==='product'||panel==='case')&&items(panel)}
          {panel==='team'&&<>
            {text('culture',['介绍协作方式和价值观','How the company works'])}
            {text('team',['请勿填写未获同意的成员信息','Do not include staff information without consent'])}
            {!virtual&&<>{media('teamImage')}<small>{t('请只选已获许可的企业图片。公开团队图需单独授权此图，并在发布时再次确认团队展示。','Use cleared company images only. Approve this image separately and confirm team display at publication.')}</small></>}
            {text('office',['办公地点和工作环境','Working environment'])}{media('office')}
          </>}
          {panel==='contact'&&<>
            {text('contact',['只填写可公开的企业联系渠道','Business contact channels approved for publication'])}
            {text('join',['介绍招聘方向。此处不会创建岗位。','Describe hiring areas. This does not create jobs.'])}
            <small>{virtual?t('仅保存在虚构企业草稿中。访客不会看到联系方式和招聘入口。','Stored only in the fictional draft. Visitors cannot see contact details or recruitment links.'):t('招聘页只显示经确认且未过期的公开岗位。','Only approved, active public listings appear on the careers page.')}</small>
          </>}
          {panel==='media'&&<>
            <p>{t('图片默认仅企业内部可见。先在栏目中选择并保存，再逐图授权。更换图片不会继承授权。','Private by default. Select and save an image, then approve each use. Replacement clears permission.')}</p>
            <label>{t('上传企业图片','Upload a company image')}
              <input type="file" disabled={dirty} accept="image/png,image/jpeg,image/webp" onChange={e=>{
                const f=e.target.files?.[0];e.target.value='';if(f)void send('upload',{},f);
              }}/></label>
            <small>{t('请先保存修改。PNG、JPG、WebP，原图至多 15 MiB。','Save edits first. PNG, JPG, WebP, up to 15 MiB per original.')}</small>
            {uploaded&&state.assets.some(a=>a.id===uploaded)&&<div className="ecv-consent">
              <span>{state.assets.find(a=>a.id===uploaded)?.name}</span>
              <label>{t('将新素材关联到','Attach new image to')}
                <select value={destination} onChange={e=>pick(e.target.value)}>
                  <option value="">{t('选择企业官网栏目','Choose a company section')}</option>
                  {(Object.keys(names) as Slot[]).filter(k=>!virtual||k!=='teamImage').map(k=><option key={k} value={k}>{tr(names[k])}</option>)}
                  {draft.items.map((item,i)=><option key={item.id} value={item.id}>{tr(itemKinds[item.type])} · {item[locale].name||item[nextLang(locale)].name||i+1}</option>)}
                </select>
              </label>
              {destination&&selected.has(destination)&&<small>{t('此栏目已有图片。保存替换后，原图片的公开授权将失效。','Saving a replacement will end permission for the previous image.')}</small>}
              <div className="ecv-tools">
                <button type="button" disabled={!destination} onClick={attachUploaded}>{t('关联到草稿','Attach to draft')}</button>
                <button type="button" onClick={()=>{offer('');pick('');}}>{t('暂不关联','Keep in library')}</button>
              </div>
            </div>}
            <p>{state.assets.length} / 48</p>
            {!selected.size?<p>{t('尚未关联图片。','No images assigned.')}</p>:[...selected].map(([k,id])=>consent(k,id))}
          </>}
          {panel==='copy'&&<>
            <p>{t('仅以已保存的企业原文模拟整理。双语对照只读取已有译稿，不自动翻译。','Simulation from saved company facts. Bilingual review uses existing translations only.')}</p>
            <p>{t('本企业模拟整理次数','Company simulations')} · {state.calls}</p>
            <div className="ecv-tools" role="group" aria-label={t('文案语言','Copy language')}>
              <button type="button" aria-pressed={lang==='zh'} onClick={()=>{review(undefined);select('zh');}}>中文</button>
              <button type="button" aria-pressed={lang==='en'} onClick={()=>{review(undefined);select('en');}}>English</button>
            </div>
            <label>{t('双语对照栏目','Translation field')}
              <select value={field} onChange={e=>{focus(e.target.value as Field);review(undefined);}}>
                {(Object.keys(sections) as Field[]).filter(k=>!['contact','team'].includes(k)).map(k=><option key={k} value={k}>{tr(sections[k])}</option>)}
              </select></label>
            <div className="ecv-tools">{(Object.keys(tasks)as(keyof typeof tasks)[]).map(k=><button type="button" disabled={dirty} key={k}
              onClick={()=>void send('assist',{task:k,lang,field})}>{tr(tasks[k])}</button>)}</div>
            {state.refinement&&canEdit&&!dirty&&!busy&&<CompanyRefinement
              key={JSON.stringify([state.version,state.refinement.epoch,state.refinement.used,lang,scope])}
              lang={lang} used={state.refinement.used} epoch={state.refinement.epoch} version={state.version}
              source={state.draft[lang].introduction} api={api}
              apply={text=>change({...draft,[lang]:{...draft[lang],introduction:text}})}/>}
            {advice&&<>
              <p>{t('原文','Source')} · {advice.source}</p><p>{t('建议','Suggestion')} · {advice.suggestion}</p>
              <button type="button" onClick={()=>{select(advice.lang);change({...draft,[advice.lang]:{...draft[advice.lang],[advice.field]:advice.suggestion}});}}>
                {t('已核对，填入编辑区','Reviewed, use in editor')}</button>
              <button type="button" onClick={()=>review(undefined)}>{t('取消','Cancel')}</button>
            </>}
          </>}
          {panel==='versions'&&<>
            {workspaceNavigation&&<small>{state.slug} · v{state.version} · {state.published?t('有已发布版本','Published version'):t('未发布','Not published')}</small>}
            {state.published&&<>
              <p>{t('发布回执','Published')} · v{state.published.version} · {new Date(state.published.at).toLocaleString()}</p>
              <small>{state.published.id}</small>
              {state.publicOrigin&&<p><a target="_blank" rel="noreferrer" href={state.publicOrigin+(virtual?'/company/virtual/':'/company/')+state.slug+'?lang='+previewLocale}>{t('访客入口','Visitor link')}</a></p>}
            </>}
            <p>{t('先保存并提交审核。仅所有者和管理员可确认发布。','Save and submit for review. Only owners and admins can publish.')}</p>
            <button type="button" disabled={dirty||state.review!==null} onClick={()=>void send('review')}>{state.review?t('已提交','Submitted'):t('提交审核','Submit for review')}</button>
            {canRelease&&<>
              {!virtual&&<label><input type="checkbox" checked={contact} onChange={e=>{acceptContact(e.target.checked);accept(false);}}/>{t('确认公开企业联系方式','Publish business contact information')}</label>}
              {!virtual&&<label><input type="checkbox" checked={team} onChange={e=>{acceptTeam(e.target.checked);accept(false);}}/>{draft.teamImage?t('团队介绍和团队图片均已获同意，可公开','The team description and image are approved for publication'):t('团队介绍已获同意，可公开','Team content approved for publication')}</label>}
              <label><input type="checkbox" checked={approve} onChange={e=>accept(e.target.checked)}/>{t('已审核双语内容、素材授权与发布范围','I reviewed both languages, media rights and publication scope')}</label>
              {state.textExhibit?<p>{t('当前展览只展示已确认的文字版。保存和图片授权不会更换线上版本。','The exhibition keeps its approved text. Saving or granting an image does not replace it.')}</p>:!state.ready&&<p>{t('访客服务未接入，暂不能发布。','The visitor service is not connected.')}</p>}
              <div className="ecv-tools">
                <button type="button" className="s8-primary" disabled={dirty||!approve||!state.ready||state.review!==state.version}
                  onClick={()=>void send('publish',{confirm:true,team,contact})}>
                  {state.published?t('更新官网','Publish update'):t('发布官网','Publish website')}</button>
                {state.published&&<button type="button" disabled={dirty} onClick={()=>{
                  if(window.confirm(t('撤回后访客将无法打开官网。保留网址和草稿。','Withdraw the website? The address and draft are retained.')))void send('withdraw',{confirm:true});
                }}>{t('撤回发布','Withdraw website')}</button>}
              </div>
            </>}
            {state.address?.owner&&<section className="ecv-company-address">
              <h4>{t('企业网址','Company address')}</h4>
              <code>{virtual?'/company/virtual/':'/company/'}{state.slug}</code>
              {state.address.state==='recovering'?<>
                <p>{state.address.days?t('恢复期剩余天数','Days remaining')+' '+state.address.days:t('待人工核查，不能自动重新分配。','Awaiting review. No automatic reassignment.')}</p>
                <button type="button" disabled={dirty||!state.address.days} onClick={()=>{
                  if(window.confirm(t('恢复网址持有资格？官网不会自动重新发布。','Keep this address without republishing?')))
                    void send('cancel',{label:state.slug,confirm:true});
                }}>{t('取消释放','Cancel release')}</button>
              </>:<button type="button" disabled={dirty} onClick={()=>{
                if(window.confirm(t('释放后立即停止访问。30 天内可恢复。届满后合格网址可能被其他企业取得，外部旧链接仍可能被访问。私人稿与历史保留。','Access stops immediately. Recover within 30 days. Eligible names may then be reassigned and old external links may reach a new holder. Private drafts and history remain.'))&&
                 window.prompt(t('再次确认，请输入短名','Type the address label to confirm')+' '+state.slug)===state.slug)
                  void send('release',{label:state.slug,confirm:true});
              }}>{t('释放网址','Release address')}</button>}
            </section>}
            <h4>{t('版本历史','History')}</h4>
            {!state.history.length&&<p>{t('保存后会记录版本。','Save to create a revision.')}</p>}
            {state.history.map(v=><div key={v.version} className="ecv-consent"><span>v{v.version} · {tr(labels[v.action])} · {new Date(v.at).toLocaleString()}</span>
              <button type="button" disabled={dirty||v.version===state.version} onClick={()=>{
                if(window.confirm(t('恢复为新草稿，不自动公开。','Restore as a new draft without republishing?')))void send('restore',{target:v.version,confirm:true});
              }}>{t('恢复为草稿','Restore draft')}</button>
            </div>)}
          </>}
        </fieldset>
        </div>
        {workspaceNavigation&&<div className="ecv-save-row">{message}{controls}</div>}
      </div>
      <div className="ecv-preview">
        <div className="ecv-preview-guide">
        {workspaceNavigation&&!preview?<div className="ecv-guide-actions">
          <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>openPreview(true)}>{t('预览已保存网站','Preview saved site')}</button>
          <small>{examplesVisible?t('灰色为填写示例，不会保存','Grey examples are not saved'):t('编辑预览，含私有内容','Editing preview includes private content')}</small>
          <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>toggleExamples(!examplesVisible)}>
            {examplesVisible?t('隐藏示例','Hide examples'):t('显示示例','Show examples')}</button>
        </div>:<small>{preview?t('仅预览已勾选且获准的内容','Only approved selections'):t('编辑预览，含私有内容','Editing preview includes private content')}</small>}
        {switchLanguage}
        </div>
        {!d.name.trim()&&<small>{t('在企业名片中填写当前语言的企业名称。此语言暂不对外展示。','Add a company name in this language to make its page available.')}</small>}
        {missing.length>0&&<p role="alert">{t('部分图片暂时无法预览。','Some images could not be previewed.')}
          <button type="button" disabled={!!busy} onClick={()=>retry(n=>n+1)}>{t('重试读取图片','Retry images')}</button></p>}
        {workspaceNavigation&&!preview?<SectionPreview title={t('企业官网预览','Website preview')} html={doc} target={anchor}
          settled={[...selected.values()].every(id=>assets[id]||missing.includes(id))}/>:
          <iframe sandbox="" referrerPolicy="no-referrer" title={t('企业官网预览','Website preview')} srcDoc={doc}/>}
      </div>
    </div>
    {workspaceNavigation&&<dialog className="ecv-website-dialog" ref={modal} onClose={()=>setDialogView(null)}
      aria-label={savedView?t('预览已保存网站','Preview saved site'):t('完整预览','Full preview')}>
      {dialogView&&<><div className="ecv-preview-guide">
        <strong>{savedView?t('已保存的企业草稿','Saved company draft'):preview?t('仅预览已勾选且获准的内容','Only approved selections'):t('编辑预览，含私有内容','Editing preview includes private content')}</strong>
        {switchLanguage}
        <button type="button" onClick={()=>modal.current?.close()}>{t('关闭','Close')}</button>
      </div>
      <iframe sandbox="" referrerPolicy="no-referrer" title={t('完整网站','Full website')}
        srcDoc={savedView?savedDocument(state.draft):doc}/></>}
    </dialog>}
  </div>;
}
