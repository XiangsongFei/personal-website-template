'use client';

import {useCallback,useEffect,useRef,useState,useSyncExternalStore,type KeyboardEvent,type ReactNode} from 'react';
import {
  assetId,assetLimit,assetMime,filesPath,filename,isPdf,maxFiles,parseCatalog,parseReceipt,slotKind,
  type Asset,type AssetKind,type Catalog,
} from '../../lib/assets/contract';
import {announceFileReferenceChange} from '../../lib/assets/reference-change';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {assignExperienceFile,endFileExperience,experienceBlob,experienceProjectIds,experienceUrl,fileExperiencePhase,
  readFileExperience,releaseExperienceUrl,removeExperienceFile,removeFailedExperienceFile,resetFileExperience,selectExperienceFile,subscribeFileExperience,verifyFileExperience,type ExperienceAsset} from '../../lib/assets/local-experience';
import {readWorkspaceSnapshot,useWorkspaceSnapshot} from './workspace-draft';
import {LocalPdfPreviewButton} from './local-pdf-preview';
import {LocalImagePreviewButton} from './local-image-preview';
import {MediaMenu} from './media-menu';
import {sampleShareAssets} from '../../lib/pdf-share/examples';
import {WorkspaceLink} from './workspace-link';
import {FileConfirmation,FileDialog,useFileDialog} from './local-file-dialog';
import {isLocalPdf,localFileAccept,localFileFitsSlot,localStorageLimit,type LocalFileFailure,type LocalFileKind} from '../../lib/assets/local-file-contract';
import decoderNotices from '../../lib/assets/heif-decoder/THIRD-PARTY-NOTICES.txt?url&no-inline';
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
    checkingSlot:local.checkingSlot, bytes:local.bytes, failures:local.failures,
    clear:()=>resetFileExperience(scope),end:()=>endFileExperience(scope),
    removeFailure:(id:string)=>removeFailedExperienceFile(scope,id),
    remove:(id:string,slots:readonly string[])=>removeExperienceFile(scope,id,slots,
      experienceProjectIds(readWorkspaceSnapshot(scope)?.draft.projects??[])),
    catalog:{files:Array.from(local.files.values(),entry=>entry.asset),projectIds,
      references:Object.fromEntries(Object.entries(local.references)
        .filter(([slot])=>!slot.startsWith('project:')||projectIds.includes(slot.slice(8)))),
      capabilities:{png:true,pdf:true}},
    assign:(slot:string,id:string|null)=>assignExperienceFile(scope,slot,id,projectIds),
    async upload(kind:LocalFileKind,file:File,slot?:string,retry?:string){
      const id=await selectExperienceFile(scope,kind,file,slot,retry);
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

export function FileExperienceControls({scope}:{scope:string|undefined}){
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
    if(!id||!key||!kind||isLocalPdf(kind))return;
    if(state==='local'){
      if(!lifetime)return;
      const blob=experienceBlob(lifetime,id,'thumbnail');
      const url=blob&&experienceUrl(lifetime,id,blob);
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

export function PrivatePdfDownload({scope,asset,lifetime,label,buttonClass='dashboard-action'}:{scope?:string;asset:DisplayAsset;lifetime?:AbortController;label:ReactNode;buttonClass?:string}){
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
      const url=blob&&experienceUrl(lifetime,asset.id,blob);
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
    const message=workspace.notice==='checking'?t('正在本地检查文件','Checking file locally'):
      workspace.notice&&failureMessage(workspace.notice,t);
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

export function FilesWorkspace({scope,enabled,experience,share}:{scope:string|undefined;enabled:boolean;experience:boolean;share:boolean}){
  const draft=useWorkspaceSnapshot()?.draft;
  const projects=draft?.projects??[];
  const workspace=useAssetWorkspace(scope,enabled,experience,experienceProjectIds(projects));
  if(experience&&!enabled)return <LocalFilesWorkspace scope={scope} workspace={workspace?.mode==='experience'?workspace:undefined} projects={projects} initials={draft?.profile.shared.avatarInitials}/>;
  return <RealFilesWorkspace workspace={workspace?.mode==='real'?workspace:undefined} share={share}/>;
}

function RealFilesWorkspace({workspace,share}:{workspace?:RealWorkspace;share:boolean}){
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
          ?<div className="media-directory-actions"><PrivatePdfDownload scope={workspace.scope} asset={asset} label={t('私有下载','Private download')}/>
            {share&&<ShareFileLink id={asset.id} name={asset.name}/>}</div>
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

const localType={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WebP','image/heic':'HEIC','image/heif':'HEIF','application/pdf':'PDF'};
const imageFormats='PNG · JPEG/JPG · WebP · HEIC/HEIF';
function ImageLimits(){
  const {t}=useAssetCopy();
  return <><small className="media-format">{imageFormats}</small>
    <small className="media-format-limit">{t('最大文件大小：','Maximum file size: ')}<span>{'10\u00a0MiB'}</span></small></>;
}

function failureMessage(reason:LocalFileFailure,t:(zh:string,en:string)=>string){
  const messages:Record<LocalFileFailure,string>={
    format:t('不支持此文件格式。','This file format is unsupported.'),
    mismatch:t('文件扩展名、声明类型或实际内容不一致。','The extension, declared type, or file contents do not match.'),
    size:t('文件为空或超过单个文件大小上限。','The file is empty or exceeds the size limit.'),
    dimensions:t('图片尺寸超限，或解码所需资源超过上限。','The image exceeds the dimensions or decoder resource limits.'),
    'image-invalid':t('文件无法使用：图片损坏或浏览器解码失败。','The file could not be used: the image is damaged or could not be decoded.'),
    thumbnail:t('无法生成符合限制的图片缩略图。','A thumbnail within the limits could not be generated.'),
    'heif-unsupported':t('不支持此 HEIC/HEIF 编码变体。','This HEIC/HEIF encoding variant is unsupported.'),
    'heif-unavailable':t('HEIC/HEIF 解码器暂不可用或解码超时。','The HEIC/HEIF decoder is unavailable or timed out.'),
    'pdf-invalid':t('无法验证此 PDF 的内容。','This PDF’s contents could not be verified.'),
    'pdf-format':t('无法识别文件的 PDF 格式或版本。','The PDF format or version could not be recognized.'),
    'pdf-structure':t('此 PDF 的交叉引用或对象流结构无法在本地验证。','This PDF’s cross-reference or object stream structure could not be verified locally.'),
    'pdf-encrypted':t('本地验证不支持加密 PDF。','Local verification does not support encrypted PDFs.'),
    'pdf-annotations':t('此 PDF 含有本地验证不支持的批注或链接。','This PDF has annotations or links that local verification does not support.'),
    'pdf-active':t('此 PDF 含有不支持的表单、操作或其他交互内容。','This PDF contains unsupported forms, actions, or other interactive content.'),
    'pdf-pages':t('PDF 超过 20 页上限。','The PDF exceeds the 20-page limit.'),
    'pdf-read':t('无法读取完整文件。请先将 PDF 下载到本机，再重新选择。','The full file could not be read. Download a local copy of the PDF, then select it again.'),
    'pdf-unavailable':t('PDF 检查暂不可用或已超时。请重试。','PDF verification is unavailable or timed out. Try again.'),
    full:t('已达到本地文件数量或总容量上限。','The local file count or total storage limit has been reached.'),
    filename:t('无法使用此文件名称。','This filename could not be used.'),
    unavailable:t('无法完成文件检查，请重新选择。','The file could not be checked. Choose it again.'),
  };
  return messages[reason];
}
function displaySize(bytes:number,locale:string){
  const unit=bytes>=1024*1024?1024*1024:bytes>=1024?1024:1;
  return new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(bytes/unit)+' '+({1:'B',1024:'KiB',1048576:'MiB'}[unit]);
}

function MediaThumbnail({workspace,file,initials,deferred=false}:{
  workspace:LocalWorkspace;file?:ExperienceAsset;initials?:string;deferred?:boolean;
}){
  return <span className={initials!==undefined?'media-thumbnail media-portrait':'media-thumbnail'}>
    {file&&isLocalPdf(file.kind)?<PreviewIcon kind="file"/>:
      <PrivateAssetImage scope={undefined} lifetime={workspace.lifetime} asset={file} alt={deferred?'':file?.name??''}
        deferred={deferred} fallback={initials!==undefined?<span aria-hidden="true">{initials.trim()||'—'}</span>:<PreviewIcon kind="file"/>}/>}
  </span>;
}

function LocalFilePicker({workspace,kind,slot,label,primary=false,retry}:{
  workspace:LocalWorkspace;kind:LocalFileKind;slot?:string;label:string;primary?:boolean;retry?:string;
}){
  const field=useRef<HTMLInputElement>(null);
  const disabled=workspace.notice==='checking';
  return <>
    <button type="button" className={primary?'media-button media-button-primary':'media-button'} disabled={disabled}
      onClick={()=>field.current?.click()}>{label}</button>
    <input className="media-file-input" type="file" ref={field} hidden disabled={disabled} accept={localFileAccept(kind)} aria-label={label}
      onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void workspace.upload(kind,file,slot,retry);
        event.currentTarget.value='';
      }}/>
  </>;
}

function LocalLibraryPicker({workspace,slot,title,kind,selected,disabled}:{
  workspace:LocalWorkspace;slot:string;title:string;kind:AssetKind;selected?:string;disabled:boolean;
}){
  const {t,locale}=useAssetCopy(),dialog=useFileDialog();
  const label=t('从素材库选择','Choose from library');
  const options=workspace.catalog.files.filter(file=>localFileFitsSlot(file.kind,kind));
  function moveFocus(event:KeyboardEvent<HTMLButtonElement>,index:number){
    const next=({ArrowDown:index+1,ArrowUp:index-1,Home:0,End:options.length-1} as Record<string,number>)[event.key];
    if(next===undefined||event.altKey||event.ctrlKey||event.metaKey)return;
    event.preventDefault();
    const buttons=event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.media-library-item');
    buttons?.[(next+options.length)%options.length]?.focus();
  }
  return <>
    <button className="media-button media-library-trigger" type="button"
      aria-haspopup="dialog" aria-label={label+' · '+title} disabled={disabled||!options.length}
      onClick={dialog.show}>{label}</button>
    {dialog.open&&<FileDialog title={label+' · '+title} close={dialog.close} className="media-library-dialog">
      <div className="media-library-list">{options.map((file,index)=><button key={file.id} type="button"
        className="media-library-item" aria-pressed={file.id===selected}
        onKeyDown={event=>moveFocus(event,index)}
        data-dialog-focus={file.id===selected||!selected&&index===0?'':undefined}
        onClick={()=>{workspace.assign(slot,file.id);dialog.close();}}>
        <MediaThumbnail workspace={workspace} file={file} deferred/>
        <span className="media-file-copy"><strong title={file.name}>{file.name}</strong>
          <small>{localType[file.mime]} · {displaySize(file.size,locale)}</small></span>
        {file.id===selected&&<span className="media-library-selected">{t('当前','Current')}</span>}
      </button>)}</div>
      <div className="record-confirm-actions">
        <button className="media-button" type="button" onClick={dialog.close}>{t('取消','Cancel')}</button>
      </div>
    </FileDialog>}
  </>;
}

function LocalAssetSlot({workspace,slot,initials,heading}:{
  workspace:LocalWorkspace;slot:string;initials?:string;heading?:string;
}){
  const {t,locale,labels}=useAssetCopy();
  const kind=slotKind(slot);
  if(!kind)return null;
  const pdf=isPdf(kind),portrait=kind==='avatar',project=kind==='image';
  const title=heading??(project?t('项目图片','Project image'):labels[kind]);
  const file=workspace.catalog.files.find(item=>item.id===workspace.catalog.references[slot]);
  const checking=workspace.checkingSlot===slot;
  const choose=portrait?(file?t('更换头像','Replace portrait'):t('选择头像','Choose portrait')):
    project?t('从设备选择','Choose from device'):(file?t('替换文件','Replace file'):t('选择文件','Choose file'));
  const pick=<LocalFilePicker workspace={workspace} kind={kind} slot={slot} label={choose} primary={portrait||!file&&!project}/>;
  const library=<LocalLibraryPicker workspace={workspace} slot={slot} title={title} kind={kind} selected={file?.id} disabled={checking}/>;
  const remove=file&&<button type="button" className="media-button media-button-subtle" disabled={checking}
    onClick={()=>workspace.assign(slot,null)}>{portrait?t('移除头像','Remove portrait'):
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
          :(pdf||project)&&<small>{pdf?t('尚未选择文件','No file selected'):t('尚未关联图片','No image assigned')}</small>}
        {!file&&!project&&(pdf?<small className="media-format">{t('静态 PDF · 20 MiB · 最多 20 页','Static PDF · 20 MiB · Up to 20 pages')}</small>:<ImageLimits/>)}
      </div>
    </div>
    <div className="media-slot-actions">
      {pdf&&file&&<>
        <LocalPdfPreviewButton id={file.id} name={file.name} lifetime={workspace.lifetime} download={download}/>
        {download}
      </>}
      {(project||pdf&&file)?<MediaMenu label={project?(file?t('管理图片','Manage image'):t('添加项目图片','Add project image')):t('更多操作','More actions')}>
        {pick}{library}
        {project&&file&&<LocalImagePreviewButton asset={file} lifetime={workspace.lifetime}
          download={download} label={t('查看图片','View image')}/>}
        {remove}
      </MediaMenu>:<>{pick}{library}{remove}</>}
    </div>
  </section>;
}

function ShareFileLink({id,name,example=false}:{id:string;name:string;example?:boolean}){
  const {t}=useAssetCopy();
  const label=example?t('分享示例','Share sample'):t('分享','Share');
  return <WorkspaceLink className="media-button" href={'/dashboard/shares?asset='+id} aria-label={label+' · '+name}>{label}</WorkspaceLink>;
}

function LocalFilesWorkspace({scope,workspace,projects,initials}:{
  scope?:string;workspace?:LocalWorkspace;projects:readonly ProjectDraft[];initials?:string;
}){
  const {t,locale,labels}=useAssetCopy();
  const [filter,setFilter]=useState<'all'|'images'|'pdf'>('all');
  const records=projects.filter(row=>row.clientId.startsWith('local-')&&workspace?.catalog.projectIds.includes(row.clientId.slice(6)));
  const names=new Map(records.map((row,index)=>[row.clientId.slice(6),row.translations[locale]?.title?.trim()||
    row.translations[locale==='zh'?'en':'zh']?.title?.trim()||t('项目','Project')+' '+(index+1)]));
  const usage=(slot:string)=>slot.startsWith('project:')?names.get(slot.slice(8)):labels[slot as 'avatar'|'pdf-zh'|'pdf-en'];
  const filterLabels={all:t('全部文件','All files'),images:t('图片','Images'),pdf:'PDF'};
  const files=workspace?.catalog.files??[];
  const shown=files.filter(asset=>filter==='all'||isLocalPdf(asset.kind)===(filter==='pdf'));
  return <div className="private-assets-workspace media-workspace">
    <header className="media-page-heading">
      <h1>{t('文件管理','File management')}</h1>
      <p>{t('在这里管理头像、项目图片和中英文简历。','Manage your portrait, project images, and résumés.')}</p>
      <FileExperienceControls scope={scope}/>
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
        <div className="media-file-copy media-project-limits"><ImageLimits/></div>
        {records.length?<div className="media-projects">{records.map(row=>{
          const id=row.clientId.slice(6);
          return <LocalAssetSlot key={id} workspace={workspace} slot={'project:'+id} heading={names.get(id)}/>;
        })}</div>:<p className="media-empty">{t('添加项目后，可在这里将素材关联到项目。','Add a project to attach an image from your library.')}</p>}
      </section>
      <section className="media-section media-directory" aria-labelledby="media-directory">
        <header className="media-section-heading">
          <div><h2 id="media-directory" tabIndex={-1}>{t('文件目录','File directory')}</h2>
            <p>{files.length} / {maxFiles} {t('个文件','files')} · {displaySize(workspace.bytes,locale)} / {displaySize(localStorageLimit,locale)}</p></div>
          <div className="media-directory-actions">
            <MediaMenu label={t('添加素材','Add to library')}>
              <LocalFilePicker workspace={workspace} kind="image" label={t('添加图片','Add image')}/>
              <LocalFilePicker workspace={workspace} kind="pdf" label={t('添加 PDF 文件','Add PDF file')}/>
            </MediaMenu>
            <MediaMenu label={filterLabels[filter]} accessibleLabel={t('筛选文件类型','Filter by file type')+' · '+filterLabels[filter]}>
              {(Object.keys(filterLabels) as (keyof typeof filterLabels)[]).map(key=>
                <button type="button" className="media-button" key={key} aria-pressed={key===filter}
                  onClick={()=>setFilter(key)}>{filterLabels[key]}</button>)}
            </MediaMenu>
            <MediaMenu compact label={t('本地文件管理','Manage local files')}>
              <FileConfirmation label={t('清除本地文件','Clear local files')}
                title={t('清除全部本地文件？','Clear all local files?')}
                description={t('将清除当前浏览器中的全部本地文件、添加失败记录和相关引用。','This removes all local files, failed additions, and their references from this browser.')}
                confirmLabel={t('确认清除','Clear all')} onConfirm={workspace.clear}/>
              <button className="media-button" type="button" onClick={workspace.end}>{t('结束本地文件会话','End local file session')}</button>
            </MediaMenu>
          </div>
        </header>
        {shown.length?<ul className="private-assets-list media-file-list">{shown.map(file=>{
          const slots=Object.entries(workspace.catalog.references).filter(([,id])=>id===file.id).map(([slot])=>slot);
          const positions=slots.map(slot=>usage(slot)??t('项目图片','Project image'));
          const download=<PrivatePdfDownload asset={file} lifetime={workspace.lifetime} label={t('下载','Download')} buttonClass="media-button"/>;
          return <li key={file.id}>
            <div className="media-directory-file">
              <MediaThumbnail workspace={workspace} file={file} deferred/>
              <div className="media-file-copy"><strong title={file.name}>{file.name}</strong>
                <small>{localType[file.mime]} · {displaySize(file.size,locale)}</small></div>
            </div>
            <span className="media-use">{positions.length?positions.join(' · '):t('未引用','Unused')}</span>
            <div className="media-directory-actions">
              {isLocalPdf(file.kind)?<LocalPdfPreviewButton id={file.id} name={file.name} lifetime={workspace.lifetime} download={download}/>:
                <LocalImagePreviewButton asset={file} lifetime={workspace.lifetime} label={t('查看','View')} download={download}/>}
              {download}
              <FileConfirmation label={t('删除','Delete')} accessibleLabel={t('删除','Delete')+' '+file.name}
                title={t('删除本地文件','Delete local file')+' · '+file.name}
                description={positions.length?t('将删除此浏览器中的文件，并同时移除以下引用。','This deletes the file from this browser and removes the references below.'):
                  t('将删除此浏览器中的文件。','This deletes the file from this browser.')}
                confirmLabel={t('确认删除','Delete file')} onConfirm={()=>workspace.remove(file.id,slots)}>
                {!!positions.length&&<ul className="media-delete-positions">{positions.map((position,index)=><li key={slots[index]}>{position}</li>)}</ul>}
              </FileConfirmation>
            </div>
          </li>;
        })}</ul>:<p className="media-empty">{files.length?t('此分类暂无文件。','No files match this filter.'):
          t('选择头像、简历或项目图片后，文件会显示在这里。','Portraits, résumés, and project images appear here once selected.')}</p>}
        {!!workspace.failures.length&&<section className="media-failures" aria-labelledby="media-failures">
          <h3 id="media-failures">{t('添加失败','Failed additions')}</h3>
          <ul className="private-assets-list media-file-list">{workspace.failures.map(file=>{
            const name=file.name??t('未命名文件','Unnamed file');
            return <li key={file.id}>
              <div className="media-file-copy media-directory-file media-failed-file">
                <strong title={name}>{name}</strong>
                <small>{displaySize(file.size,locale)}{file.mime?' · '+file.mime:''}</small>
              </div>
              <span className="media-failure-reason">{failureMessage(file.reason,t)}</span>
              <div className="media-directory-actions">
                <LocalFilePicker workspace={workspace} kind={file.kind} slot={file.slot} retry={file.id} label={t('重新选择','Choose again')}/>
                <FileConfirmation label={t('删除记录','Delete record')} accessibleLabel={t('删除记录','Delete record')+' '+name}
                  title={t('删除添加失败记录','Delete failed addition')+' · '+name}
                  description={t('将移除这条添加失败记录。','This removes the failed addition from the directory.')}
                  confirmLabel={t('确认删除','Delete record')} onConfirm={()=>workspace.removeFailure(file.id)}/>
              </div>
            </li>;
          })}</ul>
        </section>}
        {files.some(file=>isLocalPdf(file.kind))&&<p className="media-empty">{t('本地 PDF 保留在此浏览器。正式分享须等上传和验证服务开放后才能使用。','Local PDFs stay in this browser. Sharing them requires the online upload and verification service.')}</p>}
        {filter!=='images'&&<section aria-labelledby="share-sample-files">
          <h3 id="share-sample-files">{t('分享示例文件','Sharing samples')}</h3>
          <ul className="private-assets-list media-file-list">{sampleShareAssets.map(file=><li key={file.id}>
            <div className="media-directory-file media-file-copy"><strong>{file.name}</strong>
              <small>{file.language==='zh'?t('中文 PDF','Chinese PDF'):t('英文 PDF','English PDF')}</small></div>
            <span className="media-use">{t('合成文件','Sample file')}</span>
            <div className="media-directory-actions"><ShareFileLink id={file.id} name={file.name} example/></div>
          </li>)}</ul>
        </section>}
      </section>
    </>}
    <footer className="media-licenses"><a href={decoderNotices} download="heif-decoder-licenses.txt">
      {t('开源软件许可','Open-source licenses')}
    </a></footer>
  </div>;
}
