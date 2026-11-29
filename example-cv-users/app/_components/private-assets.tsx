'use client';

import {useCallback,useEffect,useId,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {
  assetId,assetLimit,assetMime,filesPath,filename,isPdf,maxFiles,parseCatalog,parseReceipt,slotKind,
  type Asset,type AssetKind,type Catalog,
} from '../../lib/assets/contract';
import {announceFileReferenceChange} from '../../lib/assets/reference-change';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {assignExperienceFile,endFileExperience,experienceBlob,experienceProjectIds,experienceUrl,fileExperiencePhase,
  readFileExperience,releaseExperienceUrl,resetFileExperience,selectExperienceFile,subscribeFileExperience,verifyFileExperience,type ExperienceAsset} from '../../lib/assets/local-experience';
import {readWorkspaceSnapshot,useWorkspaceSnapshot} from './workspace-draft';
import {LocalPdfPreviewButton} from './local-pdf-preview';
import {localFileAccept,localStorageLimit} from '../../lib/assets/local-file-contract';
import {useUiLocale} from './ui-locale';
import {PreviewIcon} from './preview-icons';
import type {ProjectDraft} from '../../lib/editor/records';
import './private-assets.css';

type Notice='loading'|'uploading'|'pending'|'unknown'|'ready'|'failed'|'denied'|'conflict';
const pendingPrefix='ecv-private-file-operation:';
const pendingStorage=(scope:string)=>pendingPrefix+scope;
function clearOtherPendingKeys(scope:string){
  try{
    for(let i=sessionStorage.length-1;i>=0;i--){
      const key=sessionStorage.key(i);
      if(key?.startsWith(pendingPrefix)&&key!==pendingStorage(scope))sessionStorage.removeItem(key);
    }
  }catch{/* The account boundary also authorizes every request with the current session. */}
}
function savedKey(scope:string){
  try{const value=sessionStorage.getItem(pendingStorage(scope));return assetId(value)?value:undefined;}
  catch{return;}
}
function saveKey(scope:string,key?:string){
  try{
    if(key)sessionStorage.setItem(pendingStorage(scope),key);
    else sessionStorage.removeItem(pendingStorage(scope));
  }catch{/* The current page can still check the original key. */}
}
function requestAssets(scope:string,path:string,init:RequestInit={}){
  const headers=new Headers(init.headers);
  headers.set(workspaceScopeHeader,scope);
  return fetch(filesPath+path,{...init,headers,credentials:'same-origin',cache:'no-store',redirect:'error'});
}
const rejected=(response:Response)=>response.status===401||response.status===403;

export function usePrivateAssets(scope:string|undefined,enabled:boolean){
  const active=useRef<AbortController|undefined>(undefined);
  const busy=useRef(false);
  const [state,setState]=useState<{scope:string;catalog?:Catalog;notice:Notice;pending?:string}>();
  const visible=scope&&state?.scope===scope?state:undefined;
  const load=useCallback(async(signal:AbortSignal)=>{
    if(!scope)return;
    try{
      const response=await requestAssets(scope,'',{signal});
      if(!response.ok)throw Error(rejected(response)?'denied':'failed');
      const catalog=parseCatalog(await response.json());
      if(!catalog)throw Error('failed');
      if(!signal.aborted)setState(current=>({scope,catalog,pending:current?.pending,notice:current?.pending?current.notice:'ready'}));
      return catalog;
    }catch(error){
      if(!signal.aborted)setState(current=>({scope,pending:current?.pending,notice:error instanceof Error&&error.message==='denied'?'denied':'failed'}));
    }
  },[scope]);
  useEffect(()=>{
    if(!enabled||!scope)return;
    const controller=new AbortController();
    active.current=controller;
    clearOtherPendingKeys(scope);
    const pending=savedKey(scope);
    setState({scope,notice:pending?'unknown':'loading',pending});
    void load(controller.signal);
    const stop=watchAccountSession(()=>{
      controller.abort();
      saveKey(scope);
      setState(undefined);
    });
    return ()=>{controller.abort();stop?.();busy.current=false;};
  },[enabled,scope,load]);

  const submit=async(path:string,key:string,init:RequestInit={},checking=false)=>{
    const signal=active.current?.signal;
    if(!scope||!enabled||!signal||signal.aborted||busy.current||visible?.pending&&!checking)return;
    busy.current=true;
    if(!checking)saveKey(scope,key);
    setState(current=>({...current,scope,notice:checking?'pending':'uploading',pending:key}));
    let notice:Notice='unknown', keep=true, reference=path==='/reference';
    try{
      const response=await requestAssets(scope,path,{...init,signal});
      if(rejected(response)){notice='denied';keep=true;}
      else if(response.status===409){notice='conflict';keep=checking;}
      else if(response.status<500&&!response.ok){notice='failed';keep=checking;}
      else {
        const receipt=parseReceipt(await response.json(),key);
        reference ||= checking&&receipt?.revision!==undefined;
        notice=receipt?.state??'unknown';
        keep=notice==='unknown'||notice==='pending';
      }
    }catch{/* Unknown outcomes can only be checked by the same key. */}
    finally{
      if(!signal.aborted){
        if(!keep)saveKey(scope);
        setState(current=>({...current,scope,notice,pending:keep?key:undefined}));
        if(reference&&(notice==='ready'||notice==='conflict'||notice==='unknown'||notice==='pending'))
          announceFileReferenceChange(scope);
        if(notice==='ready'||notice==='conflict'){
          await load(signal);
          if(notice==='conflict'&&!signal.aborted)setState(current=>current?{...current,notice}:current);
        }
        busy.current=false;
      }
    }
  };
  const upload=(kind:AssetKind,file:File)=>{
    if(!scope||!visible||visible.pending)return;
    const name=filename(file.name);
    if(!name||file.type!==assetMime(kind)||file.size<1||file.size>assetLimit(kind)){
      setState({...visible,notice:'failed'});
      return;
    }
    const key=crypto.randomUUID();
    return submit('/upload',key,{method:'POST',body:file,headers:{
      'content-type':assetMime(kind),'x-request-id':key,'x-asset-kind':kind,'x-asset-name':encodeURIComponent(name),
    }});
  };
  const assign=(slot:string,asset:string|null)=>{
    if(!visible?.catalog||!slotKind(slot))return;
    const requestId=crypto.randomUUID();
    return submit('/reference',requestId,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({requestId,slot,assetId:asset,expectedRevision:visible.catalog.revision})});
  };
  return {mode:'real' as const,scope:enabled&&visible?.catalog?scope:undefined,catalog:enabled?visible?.catalog:undefined,
    notice:enabled?visible?.notice:undefined,pending:visible?.pending,upload,assign,
    async refresh(){const signal=active.current?.signal;if(signal&&!signal.aborted)await load(signal);},
    check:()=>visible?.pending?submit('/operations/'+visible.pending,visible.pending,{},true):undefined};
}
type RealWorkspace=ReturnType<typeof usePrivateAssets>;

export function useAssetWorkspace(scope:string|undefined,real:boolean,experience:boolean,projectIds:readonly string[]){
  const remote=usePrivateAssets(scope,real);
  const local=useSyncExternalStore(subscribeFileExperience,()=>readFileExperience(scope),()=>undefined);
  useEffect(()=>{
    if(!scope||!experience||real)return;
    void verifyFileExperience(scope);
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)void verifyFileExperience(scope);};
    window.addEventListener('pageshow',restore);
    return ()=>window.removeEventListener('pageshow',restore);
  },[experience,real,scope]);
  if(real)return remote;
  if(!experience||!scope||!local)return;
  return {
    mode:'experience' as const, scope:undefined, lifetime:local.lifetime, notice:local.notice,pending:undefined,
    checkingSlot:local.checkingSlot, bytes:local.bytes,
    catalog:{files:Array.from(local.files.values(),entry=>entry.asset),projectIds,
      references:Object.fromEntries(Object.entries(local.references)
        .filter(([slot])=>!slot.startsWith('project:')||projectIds.includes(slot.slice(8)))),
      capabilities:{png:true,pdf:true}},
    assign:(slot:string,id:string|null)=>assignExperienceFile(scope,slot,id,projectIds),
    async upload(kind:AssetKind,file:File,slot?:string){
      const id=await selectExperienceFile(scope,kind,file,slot);
      if(id&&slot)assignExperienceFile(scope,slot,id,
        experienceProjectIds(readWorkspaceSnapshot(scope)?.draft.projects??[]));
    },
    check:undefined,
  };
}
export type AssetWorkspace=NonNullable<ReturnType<typeof useAssetWorkspace>>;
type LocalWorkspace=Extract<AssetWorkspace,{mode:'experience'}>;
export type AssetProjection=Pick<RealWorkspace,'mode'|'scope'|'catalog'>|
  Pick<LocalWorkspace,'mode'|'scope'|'catalog'|'lifetime'>;
type DisplayAsset=Asset|ExperienceAsset;
export function experienceLifetime(workspace?:AssetProjection){
  return workspace?.mode==='experience'?workspace.lifetime:undefined;
}

export function FileExperienceControls({scope,menu=false}:{scope:string|undefined;menu?:boolean}){
  const {t}=useAssetCopy();
  const phase=useSyncExternalStore(subscribeFileExperience,()=>fileExperiencePhase(scope),()=>undefined);
  if(!scope)return null;
  if(phase==='ended'||phase==='unavailable')return <div className="media-session">
    <p role="status">{phase==='ended'?t('本地文件会话已结束。','Local file session ended.'):
      t('无法核对当前工作区。','The current workspace could not be verified.')}</p>
    <button className="media-button" type="button" onClick={()=>void verifyFileExperience(scope,true)}>
      {phase==='ended'?t('恢复文件操作','Resume file operations'):t('重新核对工作区','Verify workspace again')}
    </button>
  </div>;
  if(phase!=='ready')return <p className="media-local-note" role="status">{t('正在核对工作区…','Checking workspace…')}</p>;
  return <div className="media-session">
    <p className="media-local-note">{t('文件暂存于当前浏览器，尚未保存至云端。','Files are held in this browser and have not been saved to the cloud.')}</p>
    {menu&&<details className="media-session-options">
      <summary>{t('本地文件选项','Local file options')}</summary>
      <div>
        <button className="media-button" type="button" onClick={()=>resetFileExperience(scope)}>{t('清除本地文件','Clear local files')}</button>
        <button className="media-button" type="button" onClick={()=>endFileExperience(scope)}>{t('结束本地文件会话','End local file session')}</button>
      </div>
    </details>}
  </div>;
}

export function referencedAsset(workspace:AssetProjection|undefined,slot:string){
  const catalog=workspace?.catalog;
  const id=catalog?.references[slot];
  return catalog?.files.find(file=>file.id===id&&(file.state==='ready'||file.state==='local'));
}

type ImageRead={controller:AbortController;promise:Promise<Blob|undefined>;users:number};
const imageReads=new Map<string,ImageRead>();

function readImage(scope:string,id:string,key:string){
  let read=imageReads.get(key);
  if(!read){
    const controller=new AbortController();
    const promise=requestAssets(scope,'/'+id+'/content',{signal:controller.signal})
      .then(response=>response.ok&&response.headers.get('content-type')==='image/png'?response.blob():undefined)
      .finally(()=>{if(imageReads.get(key)?.controller===controller)imageReads.delete(key);});
    read={controller,promise,users:0};
    imageReads.set(key,read);
  }
  const current=read;
  current.users++;
  return {promise:current.promise,release(){
    current.users--;
    if(current.users===0&&imageReads.get(key)===current){
      imageReads.delete(key);
      current.controller.abort();
    }
  }};
}

export function PrivateAssetImage({scope,asset,lifetime,alt,fallback=null,deferred=false,showUntilLoaded=false}:{scope:string|undefined;asset:DisplayAsset|undefined;lifetime?:AbortController;alt:string;fallback?:ReactNode;deferred?:boolean;showUntilLoaded?:boolean}){
  const [source,setSource]=useState<{key:string;url:string}>();
  const [loaded,setLoaded]=useState<string>();
  const id=asset?.id, size=asset?.size, state=asset?.state, kind=asset?.kind;
  const key=id&&state==='local'&&lifetime?'local:'+id:scope&&id?scope+':'+id:undefined;
  useEffect(()=>{
    if(!id||!key||!kind||isPdf(kind))return;
    if(state==='local'){
      if(!lifetime)return;
      const blob=experienceBlob(lifetime,id,'thumbnail');
      const url=blob&&experienceUrl(lifetime,blob);
      if(!url)return;
      let active=true;
      queueMicrotask(()=>{if(active&&!lifetime.signal.aborted)setSource({key,url});});
      return ()=>{active=false;releaseExperienceUrl(url);};
    }
    if(!scope||state!=='ready')return;
    const read=readImage(scope,id,key);
    let url:string|undefined;
    let active=true;
    const clear=()=>{
      if(!active)return;
      active=false;
      read.release();
      if(url){URL.revokeObjectURL(url);url=undefined;}
    };
    const stop=watchAccountSession(()=>{clear();setSource(undefined);});
    void read.promise.then(blob=>{
      if(!active||!blob||blob.size!==size)return;
      url=URL.createObjectURL(blob);
      setSource({key,url});
    }).catch(()=>{});
    return ()=>{stop?.();clear();};
  },[scope,id,state,size,kind,key,lifetime]);
  if(!source||source.key!==key||lifetime?.signal.aborted)return fallback;
  const ready=!showUntilLoaded||loaded===source.url;
  return <>
    {!ready&&fallback}
    {/* eslint-disable-next-line @next/next/no-img-element -- Private images are never sent to an optimizer. */}
    <img className="private-asset-image" src={source.url} alt={alt} hidden={!ready}
      loading={deferred?'lazy':undefined} decoding={deferred?'async':undefined}
      data-photo-ready={showUntilLoaded&&ready?'':undefined}
      onLoad={showUntilLoaded?()=>setLoaded(source.url):undefined} onError={()=>setSource(undefined)}/>
  </>;
}

export function PrivatePdfDownload({scope,asset,lifetime,label,buttonClass='dashboard-action'}:{scope?:string;asset:DisplayAsset;lifetime?:AbortController;label:string;buttonClass?:string}){
  const {t}=useAssetCopy();
  const [notice,setNotice]=useState(false);
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>{
    const stop=watchAccountSession(()=>active.current?.abort());
    return ()=>{stop?.();active.current?.abort();};
  },[scope,asset.id]);
  function saveUrl(url:string,release:()=>void){
    const link=document.createElement('a');
    link.href=url;link.download=asset.state==='local'||asset.name.toLowerCase().endsWith('.pdf')?asset.name:'resume.pdf';
    link.click();
    window.setTimeout(release,1000);
  }
  async function download(){
    if(asset.state==='local'){
      if(!lifetime)return;
      const blob=experienceBlob(lifetime,asset.id,'download');
      const url=blob&&experienceUrl(lifetime,blob);
      if(url)saveUrl(url,()=>releaseExperienceUrl(url));
      else setNotice(true);
      return;
    }
    if(!scope)return;
    active.current?.abort();
    const controller=new AbortController();
    active.current=controller;
    setNotice(false);
    try{
      const response=await requestAssets(scope,'/'+asset.id+'/content',{signal:controller.signal});
      if(!response.ok||response.headers.get('content-type')!=='application/pdf')throw Error('read denied');
      const bytes=await response.arrayBuffer();
      if(controller.signal.aborted||bytes.byteLength!==asset.size)return;
      // An octet-stream Blob is downloadable and is never mounted as a PDF document.
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
      saveUrl(url,()=>URL.revokeObjectURL(url));
    }catch{if(!controller.signal.aborted)setNotice(true);}
  }
  return <span><button type="button" className={buttonClass} onClick={()=>void download()}>{label}</button>
    {notice&&<span role="status"> {t('文件读取失败','File unavailable')}</span>}
  </span>;
}

function useAssetCopy(){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  return {t,locale,labels:{avatar:t('头像','Portrait'),image:t('私有图片','Private image'),
    'pdf-zh':t('中文简历 PDF','Chinese résumé PDF'),'pdf-en':t('英文简历 PDF','English résumé PDF')}};
}

export function AssetNotice({workspace}:{workspace:AssetWorkspace}){
  const {t}=useAssetCopy();
  if(workspace.mode==='experience'){
    const message=workspace.notice&&{
      checking:t('正在本地检查文件','Checking file locally'),
      invalid:t('文件无法使用。请选择有效的 PNG、JPEG、静态 WebP 或符合页数和容量限制的静态 PDF。','Choose a valid PNG, JPEG, still WebP, or a static PDF within the page and size limits.'),
      full:t('已达到本地文件数量或总容量上限。','The local file count or total storage limit has been reached.'),
    }[workspace.notice];
    return message?<p role="status" className="media-feedback">{message}</p>:null;
  }
  const notices:Record<Notice,string>={
    loading:t('正在读取文件','Reading files'),uploading:t('正在提交文件操作','Submitting file operation'),
    pending:t('待验证','Awaiting verification'),unknown:t('结果待核对，请勿重新提交','Outcome unknown. Check the original operation.'),
    ready:t('文件目录已核对','File catalog loaded'),failed:t('文件操作失败','File operation failed'),
    denied:t('当前会话或资格不能访问文件','Current session is not authorized'),
    conflict:t('文件引用版本已更新，请重新选择','File references changed. Select again.'),
  };
  return <div className="private-assets-notice">
    {workspace.notice&&<span role="status">{notices[workspace.notice]}</span>}
    {workspace.pending&&<button type="button" className="dashboard-action" onClick={()=>void workspace.check()}>{t('核对原操作','Check original operation')}</button>}
  </div>;
}

function UploadFile({workspace,kind}:{workspace:RealWorkspace;kind:AssetKind}){
  const {t,labels}=useAssetCopy();
  const capabilities=workspace.catalog?.capabilities;
  const enabled=!!capabilities&&(isPdf(kind)?capabilities.pdf:capabilities.png);
  const action=t('上传','Upload');
  return <label className="private-assets-upload">{action} {labels[kind]}
    <span>{isPdf(kind)?t('静态 PDF · 5 MiB · 最多 20 页','Static PDF · 5 MiB · Up to 20 pages'):'PNG · 64 KiB'}</span>
    <input type="file" accept={assetMime(kind)} aria-label={action+' '+labels[kind]}
      disabled={!enabled||!!workspace.pending} onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void workspace.upload(kind,file);
        event.currentTarget.value='';
      }}/>
  </label>;
}

export function AssetSlot({workspace,slot,initials}:{workspace:AssetWorkspace;slot:string;initials?:string}){
  if(workspace.mode==='experience')return <LocalAssetSlot workspace={workspace} slot={slot} initials={initials}/>;
  return <RealAssetSlot workspace={workspace} slot={slot}/>;
}

function RealAssetSlot({workspace,slot}:{workspace:RealWorkspace;slot:string}){
  const {t,labels}=useAssetCopy();
  const kind=slotKind(slot);
  if(!kind)return null;
  if(kind==='image'&&!workspace.catalog?.projectIds.includes(slot.slice(8)))return <p>{t('保存项目后可关联图片。','Save the project before attaching an image.')}</p>;
  const file=referencedAsset(workspace,slot);
  const changing=!!workspace.pending;
  const options=workspace.catalog?.files.filter(asset=>asset.state==='ready'&&asset.kind===kind)??[];
  return <section className="private-assets-slot" aria-label={labels[kind]}>
    <h3>{labels[kind]}</h3>
    {file&&!isPdf(kind)&&<PrivateAssetImage key={file.id} scope={workspace.scope} asset={file} alt={file.name}/>}
    {file&&isPdf(kind)&&workspace.scope&&<PrivatePdfDownload scope={workspace.scope} asset={file} label={t('私有下载','Private download')}/>}
    <label>{t('选择已验证文件','Choose a verified file')}
      <select value={file?.id??''} disabled={!workspace.catalog||changing||(!options.length&&!file)}
        onChange={event=>void workspace.assign(slot,event.target.value||null)}>
        <option value="">{t('无引用','No reference')}</option>
        {options.map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label>
    {file&&<button type="button" className="dashboard-action" disabled={changing}
      onClick={()=>void workspace.assign(slot,null)}>{t('移除引用','Remove reference')}</button>}
    <UploadFile workspace={workspace} kind={kind}/>
  </section>;
}

export function FilesWorkspace({scope,enabled,experience}:{scope:string|undefined;enabled:boolean;experience:boolean}){
  const draft=useWorkspaceSnapshot()?.draft;
  const projects=draft?.projects??[];
  const workspace=useAssetWorkspace(scope,enabled,experience,experienceProjectIds(projects));
  if(experience&&!enabled)return <LocalFilesWorkspace scope={scope} workspace={workspace?.mode==='experience'?workspace:undefined} projects={projects} initials={draft?.profile.shared.avatarInitials}/>;
  return <RealFilesWorkspace workspace={workspace?.mode==='real'?workspace:undefined}/>;
}

function RealFilesWorkspace({workspace}:{workspace?:RealWorkspace}){
  const [inspecting,inspect]=useState<string>();
  const {t,labels}=useAssetCopy();
  return <div className="private-assets-workspace">
    <h1>{t('文件管理','File management')}</h1>
    {workspace&&<>
      <AssetNotice workspace={workspace}/>
      <div className="private-assets-grid">
        <RealAssetSlot workspace={workspace} slot="avatar"/>
        <RealAssetSlot workspace={workspace} slot="pdf-zh"/>
        <RealAssetSlot workspace={workspace} slot="pdf-en"/>
        <section className="private-assets-slot"><h3>{labels.image}</h3><UploadFile workspace={workspace} kind="image"/></section>
      </div>
      <ul className="private-assets-list">{workspace.catalog?.files.map(asset=><li key={asset.id}>
        <strong>{asset.name}</strong> <span>{labels[asset.kind]} · {asset.size} B · {
          {ready:t('可用','Ready'),pending:t('待验证','Awaiting verification'),failed:t('失败','Failed')}[asset.state]}</span>
        <span>{Object.values(workspace.catalog?.references??{}).includes(asset.id)?t('已被当前草稿引用','Referenced by current draft'):t('未被当前草稿引用','No current draft reference')}</span>
        {asset.state==='ready'&&workspace.scope&&(isPdf(asset.kind)
          ?<PrivatePdfDownload scope={workspace.scope} asset={asset} label={t('私有下载','Private download')}/>
          :<div>
            <button type="button" className="dashboard-action" aria-expanded={inspecting===asset.id}
              aria-label={t('查看图片','View image')+' '+asset.name}
              onClick={()=>inspect(current=>current===asset.id?undefined:asset.id)}>{t('查看图片','View image')}</button>
            {inspecting===asset.id&&<PrivateAssetImage scope={workspace.scope} asset={asset} alt={asset.name}/>}
          </div>)}
      </li>)}</ul>
    </>}
  </div>;
}

const localType={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WebP','application/pdf':'PDF'};
function displaySize(bytes:number,locale:string){
  const unit=bytes>=1024*1024?1024*1024:bytes>=1024?1024:1;
  return new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(bytes/unit)+' '+({1:'B',1024:'KiB',1048576:'MiB'}[unit]);
}

function MediaThumbnail({workspace,file,initials,deferred=false}:{
  workspace:LocalWorkspace;file?:ExperienceAsset;initials?:string;deferred?:boolean;
}){
  return <span className={initials!==undefined?'media-thumbnail media-portrait':'media-thumbnail'}>
    {file&&isPdf(file.kind)?<PreviewIcon kind="file"/>:
      <PrivateAssetImage scope={undefined} lifetime={workspace.lifetime} asset={file} alt={deferred?'':file?.name??''}
        deferred={deferred} fallback={initials!==undefined?<span aria-hidden="true">{initials.trim()||'—'}</span>:<PreviewIcon kind="file"/>}/>}
  </span>;
}

function LocalFilePicker({workspace,kind,slot,label,primary=false}:{
  workspace:LocalWorkspace;kind:AssetKind;slot?:string;label:string;primary?:boolean;
}){
  const field=useRef<HTMLInputElement>(null);
  const disabled=workspace.notice==='checking';
  return <>
    <button type="button" className={primary?'media-button media-button-primary':'media-button'} disabled={disabled}
      onClick={()=>field.current?.click()}>{label}</button>
    <input className="media-file-input" type="file" ref={field} hidden disabled={disabled} accept={localFileAccept(kind)} aria-label={label}
      onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void workspace.upload(kind,file,slot);
        event.currentTarget.value='';
      }}/>
  </>;
}

function LocalAssetSlot({workspace,slot,initials,heading}:{
  workspace:LocalWorkspace;slot:string;initials?:string;heading?:string;
}){
  const {t,locale,labels}=useAssetCopy();
  const id=useId(),kind=slotKind(slot);
  const [viewImage,setViewImage]=useState<string>();
  if(!kind)return null;
  const pdf=isPdf(kind),portrait=kind==='avatar',project=kind==='image';
  const title=heading??(project?t('项目图片','Project image'):labels[kind]);
  const file=workspace.catalog.files.find(item=>item.id===workspace.catalog.references[slot]);
  const options=workspace.catalog.files.filter(item=>item.kind===kind);
  const checking=workspace.checkingSlot===slot;
  const choose=portrait?(file?t('更换头像','Replace portrait'):t('选择头像','Choose portrait')):
    project?t('从设备选择','Choose from device'):(file?t('替换文件','Replace file'):t('选择文件','Choose file'));
  const filePicker=<LocalFilePicker workspace={workspace} kind={kind} slot={slot} label={choose} primary={portrait||!file&&!project}/>;
  const library=<label className="media-library-picker" htmlFor={id}>
    <span className="media-visually-hidden">{t('从素材库选择','Choose from library')} · {title}</span>
    <select className="media-select" id={id} value="" disabled={checking||!options.length}
      onChange={event=>{if(event.currentTarget.value)void workspace.assign(slot,event.currentTarget.value);}}>
      <option value="" disabled>{t('从素材库选择','Choose from library')}</option>
      {options.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>;
  const remove=file&&<button type="button" className="media-button media-button-subtle" disabled={checking}
    onClick={()=>void workspace.assign(slot,null)}>{portrait?t('移除头像','Remove portrait'):
      project?t('移除图片','Remove image'):t('移除简历','Remove résumé')}</button>;
  const download=file&&<PrivatePdfDownload asset={file} lifetime={workspace.lifetime}
    label={t('下载','Download')} buttonClass="media-button"/>;
  return <section className={'media-slot'+(portrait?' media-slot-portrait':'')} aria-label={title} data-media-slot={slot}>
    <div className="media-slot-identity">
      <MediaThumbnail workspace={workspace} file={file} initials={portrait?initials??'':undefined}/>
      <div className="media-file-copy">
        <h3>{title}</h3>
        {file?<><strong title={file.name}>{file.name}</strong>
          <small>{localType[file.mime]} · {displaySize(file.size,locale)}</small></>
          :<small>{pdf?t('尚未选择文件','No file selected'):project?t('尚未关联图片','No image assigned'):null}</small>}
        {!project&&<small className="media-format">{pdf?t('静态 PDF · 20 MiB · 最多 20 页','Static PDF · 20 MiB · Up to 20 pages'):'PNG · JPEG/JPG · WebP · 10 MiB'}</small>}
      </div>
    </div>
    <div className="media-slot-actions">
      {pdf&&file&&<>
        <LocalPdfPreviewButton id={file.id} name={file.name} lifetime={workspace.lifetime} download={download}/>
        {download}
      </>}
      {(project||pdf&&file)?<details className="media-action-menu">
        <summary className="media-button">
          {project?(file?t('管理图片','Manage image'):t('添加项目图片','Add project image')):t('更多操作','More actions')}
        </summary>
        <div>
          {filePicker}
          {library}
          {project&&file&&<button type="button" className="media-button" aria-expanded={viewImage===file.id}
            onClick={()=>setViewImage(current=>current===file.id?undefined:file.id)}>{viewImage===file.id?t('收起','Hide'):t('查看图片','View image')}</button>}
          {remove}
        </div>
      </details>:<>{filePicker}{library}{remove}</>}
    </div>
    {project&&file&&viewImage===file.id&&<div className="media-inspection">
      <PrivateAssetImage scope={undefined} lifetime={workspace.lifetime} asset={file} alt={file.name}/>
    </div>}
  </section>;
}

function LocalFilesWorkspace({scope,workspace,projects,initials}:{
  scope?:string;workspace?:LocalWorkspace;projects:readonly ProjectDraft[];initials?:string;
}){
  const {t,locale,labels}=useAssetCopy();
  const [filter,setFilter]=useState<'all'|'images'|'pdf'>('all');
  const [inspecting,inspect]=useState<string>();
  const records=projects.filter(row=>row.clientId.startsWith('local-')&&workspace?.catalog.projectIds.includes(row.clientId.slice(6)));
  const names=new Map(records.map((row,index)=>[row.clientId.slice(6),row.translations[locale]?.title?.trim()||
    row.translations[locale==='zh'?'en':'zh']?.title?.trim()||t('项目','Project')+' '+(index+1)]));
  const usage=(slot:string)=>slot.startsWith('project:')?names.get(slot.slice(8)):labels[slot as 'avatar'|'pdf-zh'|'pdf-en'];
  const files=workspace?.catalog.files??[];
  const shown=files.filter(asset=>filter==='all'||isPdf(asset.kind)===(filter==='pdf'));
  return <div className="private-assets-workspace media-workspace">
    <header className="media-page-heading">
      <h1>{t('文件管理','File management')}</h1>
      <p>{t('在这里管理头像、项目图片和中英文简历。','Manage your portrait, project images, and résumés.')}</p>
      <FileExperienceControls scope={scope} menu/>
    </header>
    {workspace&&<>
      <AssetNotice workspace={workspace}/>
      <LocalAssetSlot workspace={workspace} slot="avatar" initials={initials}/>
      <section className="media-section" aria-labelledby="media-resumes">
        <h2 id="media-resumes">{t('简历文件','Résumés')}</h2>
        <div className="media-resumes">
          <LocalAssetSlot workspace={workspace} slot="pdf-zh"/>
          <LocalAssetSlot workspace={workspace} slot="pdf-en"/>
        </div>
      </section>
      <section className="media-section" aria-labelledby="media-projects">
        <header className="media-section-heading">
          <h2 id="media-projects">{t('项目图片','Project images')}</h2>
        </header>
        <p className="media-local-note">PNG · JPEG/JPG · WebP · 10 MiB</p>
        {records.length?<div className="media-projects">{records.map(row=>{
          const id=row.clientId.slice(6);
          return <LocalAssetSlot key={id} workspace={workspace} slot={'project:'+id} heading={names.get(id)}/>;
        })}</div>:<p className="media-empty">{t('添加项目后，可在这里将素材关联到项目。','Add a project to attach an image from your library.')}</p>}
      </section>
      <section className="media-section media-directory" aria-labelledby="media-directory">
        <header className="media-section-heading">
          <div><h2 id="media-directory">{t('文件目录','File directory')}</h2>
            <p>{files.length} / {maxFiles} {t('个文件','files')} · {displaySize(workspace.bytes,locale)} / {displaySize(localStorageLimit,locale)}</p></div>
          <div className="media-directory-actions">
            <LocalFilePicker workspace={workspace} kind="image" label={t('添加素材','Add to library')}/>
            <label className="media-filter">
            <span className="media-visually-hidden">{t('筛选文件类型','Filter by file type')}</span>
            <select className="media-select" value={filter} onChange={event=>setFilter(event.currentTarget.value as typeof filter)}>
              <option value="all">{t('全部文件','All files')}</option>
              <option value="images">{t('图片','Images')}</option>
              <option value="pdf">PDF</option>
            </select>
            </label>
          </div>
        </header>
        {shown.length?<ul className="private-assets-list media-file-list">{shown.map(file=>{
          const positions=Object.entries(workspace.catalog.references).filter(([,id])=>id===file.id)
            .map(([slot])=>usage(slot)).filter(Boolean);
          return <li key={file.id}>
            <div className="media-directory-file">
              <MediaThumbnail workspace={workspace} file={file} deferred/>
              <div className="media-file-copy"><strong title={file.name}>{file.name}</strong>
                <small>{localType[file.mime]} · {displaySize(file.size,locale)}</small></div>
            </div>
            <span className="media-use">{positions.length?positions.join(' · '):t('未引用','Unused')}</span>
            <div className="media-directory-actions">
              {isPdf(file.kind)?<LocalPdfPreviewButton id={file.id} name={file.name} lifetime={workspace.lifetime}
                download={<PrivatePdfDownload asset={file} lifetime={workspace.lifetime} label={t('下载','Download')} buttonClass="media-button"/>}/>:
                <button type="button" className="media-button" aria-expanded={inspecting===file.id}
                aria-label={t('查看图片','View image')+' '+file.name} onClick={()=>inspect(current=>current===file.id?undefined:file.id)}>
                {inspecting===file.id?t('收起','Hide'):t('查看','View')}
              </button>}
              <PrivatePdfDownload asset={file} lifetime={workspace.lifetime} label={t('下载','Download')} buttonClass="media-button"/>
            </div>
            {inspecting===file.id&&!isPdf(file.kind)&&<div className="media-inspection">
              <PrivateAssetImage scope={undefined} lifetime={workspace.lifetime} asset={file} alt={file.name}/>
            </div>}
          </li>;
        })}</ul>:<p className="media-empty">{files.length?t('此分类暂无文件。','No files match this filter.'):
          t('选择头像、简历或项目图片后，文件会显示在这里。','Portraits, résumés, and project images appear here once selected.')}</p>}
      </section>
    </>}
  </div>;
}
