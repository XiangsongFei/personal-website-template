'use client';

import {photoAccept,preparePhoto} from '../../lib/assets/prepare-photo';
import {resumeTextPath,parseTextSnapshot,applyTextContent} from '../../lib/editor/resume-text';
import {emptyDraft} from '../../lib/editor/draft';
import {ImagePermission,imageReview} from './png-permission';
import {useCallback,useEffect,useRef,useState,useSyncExternalStore,type KeyboardEvent,type ReactNode} from 'react';
import {
  assetId,assetLimit,photoLimitBytes,assetMime,assetReconcileHeader,expectedAssetSha256Header,filesPath,filename,isPdf,maxFiles,parseCatalog,parseReceipt,slotKind,
  type Asset,type AssetKind,type Catalog,
} from '../../lib/assets/contract';
import {announceSavedPreviewChange} from '../../lib/editor/saved-preview-change';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {assignExperienceFile,endFileExperience,experienceBlob,experienceProjectIds,experienceUrl,fileExperiencePhase,
  readFileExperience,releaseExperienceUrl,removeExperienceFile,removeFailedExperienceFile,resetFileExperience,selectExperienceFile,subscribeFileExperience,verifyFileExperience,type ExperienceAsset} from '../../lib/assets/local-experience';
import {readWorkspaceSnapshot,useWorkspaceSnapshot} from './workspace-draft';
import {LocalPdfPreviewButton,PdfPreviewDialog} from './local-pdf-preview';
import {ImagePreviewDialog,LocalImagePreviewButton} from './local-image-preview';
import {MediaMenu,useMediaMenuFocus} from './media-menu';
import {WorkspaceLink} from './workspace-link';
import {FileConfirmation,FileDialog,useFileDialog} from './local-file-dialog';
import {isLocalPdf,localFileAccept,localFileFitsSlot,localStorageLimit,type LocalFileFailure,type LocalFileKind} from '../../lib/assets/local-file-contract';
import decoderNotices from '../../lib/assets/heif-decoder/THIRD-PARTY-NOTICES.txt?url&no-inline';
import {useUiLocale} from './ui-locale';
import {PreviewIcon} from './preview-icons';
import type {ProjectDraft} from '../../lib/editor/records';

type Notice='uploaded'|'loading'|'uploading'|'pending'|'unknown'|'ready'|'failed'|'denied'|'conflict';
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
function requestPinnedAsset(scope:string,id:string,sha256:string,signal:AbortSignal){
  return requestAssets(scope,'/'+id+'/content',{headers:{[expectedAssetSha256Header]:sha256},signal});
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
      let response=await requestAssets(scope,path,{...init,signal});
      if(checking&&response.ok&&response.headers.get(assetReconcileHeader)==='v1'){
        await response.body?.cancel();
        response=await requestAssets(scope,path+'/reconcile',{method:'POST',signal});
      }
      if(rejected(response)){notice='denied';keep=true;}
      else if(response.status===409){notice='conflict';keep=checking;}
      else if(response.status<500&&!response.ok){notice='failed';keep=checking;}
      else {
        const receipt=parseReceipt(await response.json(),key);
        reference ||= checking&&receipt?.revision!==undefined;
        notice=receipt?.state??'unknown';
        keep=notice==='unknown'||notice==='pending';
      }
     }catch{
      // Keep the same request for reconciliation, never create a second upload.
      notice='unknown';keep=true;
    }
    finally{
      if(!signal.aborted){
        if(!keep)saveKey(scope);
        setState(current=>({...current,scope,notice,pending:keep?key:undefined}));
        if(reference&&(notice==='ready'||notice==='conflict'||notice==='unknown'||notice==='pending'))
          announceSavedPreviewChange(scope,'files');
        if(notice==='ready'||notice==='conflict'){
          const updated=await load(signal);
          if(updated&&!signal.aborted&&notice==='ready'&&path==='/upload')
            setState(current=>current?.scope===scope&&current.notice==='ready'?{...current,notice:'uploaded'}:current);
          if(notice==='conflict'&&!signal.aborted)setState(current=>current?{...current,notice}:current);
        }
        busy.current=false;
      }
    }
  };
  const upload=(kind:AssetKind,file:File)=>{
    if(!scope||!visible||visible.pending||!canUpload(visible.catalog,kind))return;
    const name=filename(file.name);
    if(!name||file.type!==assetMime(kind)||file.size<1||file.size>((kind==='avatar'||kind==='image')?photoLimitBytes(kind,visible.catalog?.capabilities.legacyWriteOnly?undefined:visible.catalog?.capabilities.photoProfile):assetLimit(kind))){
      setState({...visible,notice:'failed'});
      return;
    }
    const key=crypto.randomUUID();
    return submit('/upload',key,{method:'POST',body:file,headers:{
      'content-type':assetMime(kind),'x-request-id':key,'x-asset-kind':kind,'x-asset-name':encodeURIComponent(name),
    }});
  };
  const assign=(slot:string,asset:string|null)=>{
    if(!visible?.catalog||visible.catalog.capabilities.reference===false||!slotKind(slot))return;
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

function readImage(scope:string,id:string,sha256:string,key:string){
  let read=imageReads.get(key);
  if(!read){
    const controller=new AbortController();
    const promise=requestPinnedAsset(scope,id,sha256,controller.signal)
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
  const sha256=asset?.state==='ready'?asset.sha256:undefined;
  const key=id&&state==='local'&&lifetime?'local:'+id:scope&&id&&sha256?scope+':'+id+':'+sha256:undefined;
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
    if(!scope||!sha256)return;
    const read=readImage(scope,id,sha256,key);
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
  },[scope,id,state,size,kind,sha256,key,lifetime]);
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
      const response=await requestPinnedAsset(scope,asset.id,asset.sha256,controller.signal);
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
    uploaded:t('文件已进入私人素材库。请从素材库选择并关联到对应栏目。','Saved to your private library. Select the file from the library to attach it to the intended section.'),
    ready:t('文件目录已核对','File catalog loaded'),failed:t('文件操作失败','File operation failed'),
    denied:t('当前会话或资格不能访问文件','Current session is not authorized'),
    conflict:t('文件引用版本已更新，请重新选择','File references changed. Select again.'),
  };
  return <div className="private-assets-notice">
    {workspace.notice&&<span role="status">{notices[workspace.notice]}</span>}
    {workspace.pending&&<button type="button" className="dashboard-action" onClick={()=>void workspace.check()}>{t('核对原操作','Check original operation')}</button>}
  </div>;
}

function canUpload(catalog:Catalog|undefined,kind:AssetKind){
  return !!catalog&&(isPdf(kind)?catalog.capabilities.pdf:catalog.capabilities.png);
}

function NativeLimits({kind}:{kind:AssetKind}){
  const {t}=useAssetCopy();
  return <small className="media-format">{isPdf(kind)?
    t('静态 PDF · 5 MiB · 最多 20 页','Static PDF · 5 MiB · Up to 20 pages'):t('照片 · 原图最多 ','Photos · up to ')+(kind==='avatar'?10:15)+' MiB · JPG / PNG / WebP'}</small>;
}

function DraftPngPicker({workspace,kind,label,primary,direct=false}:{direct?:boolean;workspace:RealWorkspace;kind:'avatar'|'image';label:string;primary:boolean}){
  const {t}=useAssetCopy();
  const [choice,choose]=useState<File>();
  const [image,preview]=useState<HTMLImageElement>();
  const [problem,fail]=useState('');
  const [processing,working]=useState(false);
  const task=useRef<AbortController|null>(null);
  useEffect(()=>{
    const cancel=()=>{task.current?.abort();working(false);choose(undefined);preview(undefined);};
    const stop=watchAccountSession(cancel,true);
    return ()=>{task.current?.abort();stop?.();};
  },[workspace.scope]);
  async function selectPhoto(file:File){
    reset();const c=new AbortController();task.current=c;working(true);
    try{
      const output=await preparePhoto(file,kind,c.signal,workspace.catalog?.capabilities.legacyWriteOnly?undefined:workspace.catalog?.capabilities.photoProfile);
      if(c.signal.aborted)return;
      if(direct&&file.type==='image/png'&&file.size<=assetLimit(kind))void workspace.upload(kind,output);
      else choose(output);
    }catch(e){
      if(!c.signal.aborted)fail(e instanceof Error?e.message:'FORMAT');
    }finally{if(!c.signal.aborted)working(false);}
  }
  const disabled=!canUpload(workspace.catalog,kind)||!!workspace.pending;
  useEffect(()=>{
    if(!choice)return;
    const src=URL.createObjectURL(choice);
    let active=true;
    const img=new Image();
    img.onload=()=>{if(active)preview(img);};
    img.onerror=()=>{if(active){fail("FORMAT");choose(undefined);}};
    img.src=src;
    const stop=watchAccountSession(()=>{preview(undefined);choose(undefined);});
    return ()=>{active=false;stop?.();URL.revokeObjectURL(src);};
  },[choice]);
  function reset(){task.current?.abort();working(false);choose(undefined);preview(undefined);fail('');}
  return <>
    {!choice&&!processing&&<MediaFilePicker accept={photoAccept} label={label} primary={primary} disabled={disabled} onSelect={file=>void selectPhoto(file)}/>}
    {processing&&<><small role="status">{t('正在本机处理图片…','Preparing image locally…')}</small><button type="button" className="media-button" onClick={reset}>{t('取消','Cancel')}</button></>}
    {problem&&<small role="alert">{problem==='SIZE'?t('文件为空或超出原图大小限制。','Empty file or original too large.'):
      problem==='DIMENSIONS'?t('请选择不超过 2400 万像素、最长边 8192 像素的图片。','Choose up to 24 MP and 8192 px per side.'):
      problem==='HEIF'?t('此浏览器无法读取 HEIC，请选择 JPG 或 PNG。','HEIC is unavailable here. Choose JPG or PNG.'):
      t('图片无效或无法处理，请使用 JPG、PNG 或 WebP。','Cannot process this image. Choose JPG, PNG or WebP.')}</small>}
    {choice&&<>
      {image&&<span className="media-thumbnail"><canvas width={48} height={48} role="img"
        aria-label={t('本地预览','Local preview')} ref={canvas=>{
          if(!canvas)return;
          const scale=48/Math.max(image.naturalWidth,image.naturalHeight);
          const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
          canvas.getContext('2d')?.drawImage(image,(48-width)/2,(48-height)/2,width,height);
        }}/></span>}
      {image&&<small>{image.naturalWidth} × {image.naturalHeight} · PNG · {Math.ceil(choice.size/1024)} KiB{Math.min(image.naturalWidth,image.naturalHeight)<128?t(' · 分辨率较低',' · Low resolution'):''}</small>}
      <button type="button" className="media-button" disabled={!image||disabled} onClick={event=>{
        // Keep the project picker open for the separate attachment step.
        if(kind==='image')event.stopPropagation();
        reset();
        void workspace.upload(kind,choice);
      }}>
        {t('确认上传到私人素材库','Confirm private upload')}</button>
      <button type="button" className="media-button media-button-subtle" onClick={reset}>{t('取消','Cancel')}</button>
    </>}
  </>;
}

function NativeFilePicker({workspace,kind,label,primary=false}:{
  workspace:RealWorkspace;kind:AssetKind;label:string;primary?:boolean;
}){
  if(kind==='avatar'||kind==='image')return <DraftPngPicker workspace={workspace} kind={kind} label={label} primary={primary} direct/>;
  return <MediaFilePicker accept={assetMime(kind)} label={label} primary={primary}
    disabled={!canUpload(workspace.catalog,kind)||!!workspace.pending}
    onSelect={file=>void workspace.upload(kind,file)}/>;
}

function NativePreviewButton({scope,asset,download,label}:{
  scope:string;asset:Asset;download?:ReactNode;label:string;
}){
  const {t}=useAssetCopy(),focusMenu=useMediaMenuFocus();
  const trigger=useRef<HTMLButtonElement>(null);
  const [lifetime,setLifetime]=useState<AbortController>();
  const dismiss=useCallback(()=>{
    lifetime?.abort();
    setLifetime(undefined);
    if(focusMenu)focusMenu();
    else trigger.current?.focus();
  },[focusMenu,lifetime]);
  useEffect(()=>{
    if(!lifetime)return;
    const stop=watchAccountSession(()=>{lifetime.abort();setLifetime(undefined);});
    return ()=>{stop?.();lifetime.abort();};
  },[scope,asset.id,lifetime]);
  const mime=assetMime(asset.kind);
  const read=useCallback(async(signal:AbortSignal)=>{
    const response=await requestPinnedAsset(scope,asset.id,asset.sha256,signal);
    if(!response.ok||response.headers.get('content-type')!==mime){
      await response.body?.cancel();
      return;
    }
    const blob=await response.blob();
    return blob.size===asset.size?blob:undefined;
  },[scope,asset.id,asset.size,asset.sha256,mime]);
  const pdf=isPdf(asset.kind);
  return <>
    <button ref={trigger} className="media-button" type="button" aria-haspopup="dialog"
      aria-label={(pdf?t('查看 PDF：','View PDF: '):t('查看图片 ','View image '))+asset.name}
      onClick={()=>setLifetime(new AbortController())}>{label}</button>
    {lifetime&&(pdf?
      <PdfPreviewDialog name={asset.name} lifetime={lifetime} read={read} dismiss={dismiss} download={download}/>:
      <ImagePreviewDialog name={asset.name} mime={mime} lifetime={lifetime} read={read}
        acquire={URL.createObjectURL} release={URL.revokeObjectURL} dismiss={dismiss} download={download}/>)}
  </>;
}

export function AssetSlot({workspace,slot,initials}:{workspace:AssetWorkspace;slot:string;initials?:string}){
  if(workspace.mode==='experience')return <LocalAssetSlot workspace={workspace} slot={slot} initials={initials}/>;
  return <RealAssetSlot workspace={workspace} slot={slot} initials={initials} showProjectThumbnail/>;
}

function RealAssetSlot({workspace,slot,initials,heading,showProjectThumbnail=false}:{workspace:RealWorkspace;slot:string;
  initials?:string;heading?:string;showProjectThumbnail?:boolean}){
  const {t,locale,labels}=useAssetCopy();
  const kind=slotKind(slot);
  if(!kind||(isPdf(kind)&&(!workspace.catalog||workspace.catalog.capabilities.pngOnly)))return null;
  if(kind==='image'&&!workspace.catalog?.projectIds.includes(slot.slice(8)))
    return <p className="media-empty">{t('保存项目并展开该项目后可关联图片。','Save and expand the project before attaching an image.')}</p>;
  const pdf=isPdf(kind),portrait=kind==='avatar',project=kind==='image';
  const title=heading??(project?t('项目图片','Project image'):labels[kind]);
  const file=workspace.catalog?.files.find(asset=>asset.id===workspace.catalog?.references[slot]&&asset.state==='ready');
  const options=workspace.catalog?.files.filter(asset=>asset.state==='ready'&&asset.kind===kind)??[];
  const changing=!!workspace.pending||!workspace.catalog||workspace.catalog.capabilities.reference===false;
  const uploadLabel=portrait?t('上传头像','Upload portrait'):project?t('从设备上传','Upload from device'):t('上传文件','Upload file');
  const pick=showProjectThumbnail&&(kind==='avatar'||kind==='image')?
    <DraftPngPicker key={slot+workspace.scope} workspace={workspace} kind={kind} primary={portrait&&!file}
      label={file?(portrait?t('更换头像','Replace portrait'):t('更换图片','Replace image')):uploadLabel}/>:
    <NativeFilePicker workspace={workspace} kind={kind} label={uploadLabel} primary={portrait||!file&&!project}/>;
  const library=<MediaLibraryPicker title={title} options={options} selected={file?.id} disabled={changing}
    onSelect={id=>void workspace.assign(slot,id)}
    thumbnail={()=> <span className="media-thumbnail"><PreviewIcon kind="file"/></span>}/>;
  const remove=file&&<button type="button" className="media-button media-button-subtle" disabled={changing}
    title={t('仅解除关联，原文件保留在素材库。','Detach only. The file stays in your library.')}
    onClick={()=>void workspace.assign(slot,null)}>{portrait?t('移除头像','Remove portrait'):
      project?t('移除图片','Remove image'):t('移除简历','Remove résumé')}</button>;
  const download=file&&pdf&&<PrivatePdfDownload scope={workspace.scope} asset={file} label={t('下载','Download')} buttonClass="media-button"/>;
  const view=file&&workspace.scope&&<NativePreviewButton key={file.id} scope={workspace.scope} asset={file}
    download={download} label={pdf?t('查看','View'):t('查看图片','View image')}/>;
  const placeholder=portrait?<span aria-hidden="true">{initials?.trim()||'—'}</span>:<PreviewIcon kind="file"/>;
  return <MediaSlotLayout slot={slot} title={title} portrait={portrait} assetId={file?.id}
    thumbnail={<span className={portrait?'media-thumbnail media-portrait':'media-thumbnail'}>
      {(portrait||project&&showProjectThumbnail)&&file?
        <PrivateAssetImage scope={workspace.scope} asset={file} alt={file.name} fallback={placeholder}/>:placeholder}
    </span>}
    detail={<>
      {file?<><strong title={file.name}>{file.name}</strong><small>{localType[assetMime(file.kind)]} · {displaySize(file.size,locale)}</small></>:
        (pdf||project)&&<small>{pdf?t('尚未选择文件','No file selected'):t('尚未关联图片','No image assigned')}</small>}
      {!file&&!project&&<NativeLimits kind={kind}/>}
      {(imageReview||workspace.catalog?.capabilities.imageConsent)&&showProjectThumbnail&&!pdf&&workspace.scope&&<ImagePermission key={workspace.scope+slot+(file?.id??'')} scope={workspace.scope} slot={slot} asset={file?.id}/>}
    </>}>
    <MediaSlotActions project={project} pdf={pdf} hasFile={!!file} actions={<>
      {pick}{library}{project&&view}{remove}
    </>}>{pdf&&<>{view}{download}</>}</MediaSlotActions>
  </MediaSlotLayout>;
}

export function FilesWorkspace({scope,enabled,experience,share}:{scope:string|undefined;enabled:boolean;experience:boolean;share:boolean}){
  const draft=useWorkspaceSnapshot()?.draft;
  const [saved,setSaved]=useState<{scope:string;rows:readonly ProjectDraft[]}>();
  useEffect(()=>{
    if(!enabled||!scope)return;
    const controller=new AbortController();
    async function load(){
      const r=await fetch(resumeTextPath+'/projects',{headers:{[workspaceScopeHeader]:scope!},credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(!r.ok||r.headers.get(workspaceScopeHeader)!==scope)throw Error('SCOPE');
      const v=parseTextSnapshot(await r.json(),'projects');
      if(!v)throw Error('PROJECTS');
      if(!controller.signal.aborted)setSaved({scope:scope!,rows:applyTextContent(emptyDraft,'projects',v.content).projects});
    }
    void load().catch(()=>{if(!controller.signal.aborted)setSaved(undefined);});
    return ()=>controller.abort();
  },[scope,enabled]);
  const projects=enabled&&saved&&saved.scope===scope?saved.rows:draft?.projects??[];
  const workspace=useAssetWorkspace(scope,enabled,experience,experienceProjectIds(projects));
  if(experience&&!enabled)return <LocalFilesWorkspace scope={scope} workspace={workspace?.mode==='experience'?workspace:undefined} projects={projects} initials={draft?.profile.shared.avatarInitials}/>;
  return <RealFilesWorkspace workspace={workspace?.mode==='real'?workspace:undefined} share={share}
    projects={projects} initials={draft?.profile.shared.avatarInitials}/>;
}

type FileFilter='all'|'images'|'pdf';

function FileFilterMenu({filter,onChange}:{filter:FileFilter;onChange:(filter:FileFilter)=>void}){
  const {t}=useAssetCopy();
  const labels={all:t('全部文件','All files'),images:t('图片','Images'),pdf:'PDF'};
  return <MediaMenu label={labels[filter]} accessibleLabel={t('筛选文件类型','Filter by file type')+' · '+labels[filter]}>
    {(Object.keys(labels) as FileFilter[]).map(key=>
      <button type="button" className="media-button" key={key} aria-pressed={key===filter}
        onClick={()=>onChange(key)}>{labels[key]}</button>)}
  </MediaMenu>;
}

function MediaHeading({children,pngOnly}:{children?:ReactNode;pngOnly?:boolean}){
  const {t}=useAssetCopy();
  return <header className="media-page-heading">
    <h1>{t('文件管理','File management')}</h1>
    <p>{pngOnly?t('在这里管理头像和项目图片。','Manage your portrait and project images.'):t('在这里管理头像、项目图片和中英文简历。','Manage your portrait, project images, and résumés.')}</p>
    {children}
  </header>;
}

function MediaSections({portrait,resumes,projects,imageLimits,library}:{portrait:ReactNode;resumes:ReactNode;
  projects?:ReactNode;imageLimits:ReactNode;library:ReactNode}){
  const {t}=useAssetCopy();
  return <>
    {portrait}
    {resumes&&<section className="media-section" aria-labelledby="media-resumes">
      <h2 id="media-resumes">{t('简历文件','Résumés')}</h2>
      <div className="media-resumes">{resumes}</div>
    </section>}
    <section className="media-section" aria-labelledby="media-projects">
      <header className="media-section-heading"><h2 id="media-projects">{t('项目图片','Project images')}</h2></header>
      <div className="media-file-copy media-project-limits">{imageLimits}</div>
      {projects?<div className="media-projects">{projects}</div>:
        <p className="media-empty">{t('添加项目后，可在这里将素材关联到项目。','Add a project to attach an image from your library.')}</p>}
    </section>
    <section className="media-section media-directory" aria-labelledby="media-directory">{library}</section>
  </>;
}

function MediaDirectoryHeading({summary,children}:{summary:ReactNode;children:ReactNode}){
  const {t}=useAssetCopy();
  return <header className="media-section-heading">
    <div><h2 id="media-directory" tabIndex={-1}>{t('文件目录','File directory')}</h2><p>{summary}</p></div>
    <div className="media-directory-actions">{children}</div>
  </header>;
}

function MediaDirectoryEmpty({hasFiles}:{hasFiles:boolean}){
  const {t}=useAssetCopy();
  return <p className="media-empty">{hasFiles?t('此分类暂无文件。','No files match this filter.'):
    t('选择头像、简历或项目图片后，文件会显示在这里。','Portraits, résumés, and project images appear here once selected.')}</p>;
}

function MediaDirectoryRow({file,thumbnail,detail,positions,children}:{file:DisplayAsset;thumbnail:ReactNode;detail:string;
  positions:readonly string[];children:ReactNode}){
  const {t}=useAssetCopy();
  return <li>
    <div className="media-directory-file">{thumbnail}
      <div className="media-file-copy"><strong title={file.name}>{file.name}</strong><small>{detail}</small></div>
    </div>
    <span className="media-use">{positions.length?positions.join(' · '):t('未引用','Unused')}</span>
    <div className="media-directory-actions">{children}</div>
  </li>;
}

function RealFilesWorkspace({workspace,share,projects,initials}:{workspace?:RealWorkspace;share:boolean;
  projects:readonly ProjectDraft[];initials?:string}){
  const [filter,setFilter]=useState<FileFilter>('all');
  const {t,locale,labels}=useAssetCopy();
  const catalog=workspace?.catalog;
  const caps=catalog?.capabilities;
  const readOnly=caps?.reference===false&&!caps.png&&!caps.pdf;
  const files=catalog?.files??[];
  const shown=files.filter(asset=>filter==='all'||isPdf(asset.kind)===(filter==='pdf'));
  const names=new Map(projects.filter(row=>row.clientId.startsWith('local-')).map(row=>[row.clientId.slice(6),
    row.translations[locale]?.title?.trim()||row.translations[locale==='zh'?'en':'zh']?.title?.trim()]));
  const usage=(slot:string)=>slot.startsWith('project:')?names.get(slot.slice(8))||t('项目图片','Project image'):
    labels[slot as 'avatar'|'pdf-zh'|'pdf-en'];
  return <div className="private-assets-workspace media-workspace">
    <MediaHeading pngOnly={caps?.pngOnly}>{readOnly?<p className="media-local-note media-native-note" role="status">
      {t('文件目录为只读，可以查看图片和简历并下载 PDF。','The file directory is read-only. You can view images and résumés and download PDFs.')}
    </p>:catalog&&caps?.reference!==false&&(caps?.png||caps?.pdf)&&<p className="media-local-note media-native-note">
      {t('文件上传并验证后，可从素材库选择并关联。','After uploading and verifying a file, choose it from the library to attach it.')}
    </p>}</MediaHeading>
    {workspace&&<AssetNotice workspace={workspace}/>}
    {workspace&&catalog&&<MediaSections
      portrait={<RealAssetSlot workspace={workspace} slot="avatar" initials={initials}/>}
      resumes={!caps?.pngOnly&&<><RealAssetSlot workspace={workspace} slot="pdf-zh"/><RealAssetSlot workspace={workspace} slot="pdf-en"/></>}
      projects={catalog.projectIds.length?catalog.projectIds.map(id=><RealAssetSlot key={id} workspace={workspace}
        slot={'project:'+id} heading={names.get(id)||t('项目','Project')+' '+id.slice(0,8)}/>):undefined}
      imageLimits={<NativeLimits kind="image"/>}
      library={<>
        <MediaDirectoryHeading summary={files.length+' / '+maxFiles+' '+t('个文件','files')}>
          {(caps?.png||caps?.pdf)&&<MediaMenu label={t('添加素材','Add to library')}>
            <NativeFilePicker workspace={workspace} kind="image" label={t('添加图片','Add image')}/>
            {!caps?.pngOnly&&<NativeFilePicker workspace={workspace} kind="pdf-zh" label={t('添加中文 PDF','Add Chinese PDF')}/>}
            {!caps?.pngOnly&&<NativeFilePicker workspace={workspace} kind="pdf-en" label={t('添加英文 PDF','Add English PDF')}/>}
          </MediaMenu>}
          {!caps?.pngOnly&&<FileFilterMenu filter={filter} onChange={setFilter}/>}
        </MediaDirectoryHeading>
        {shown.length?<ul className="private-assets-list media-file-list">{shown.map(file=>{
          const pdf=isPdf(file.kind);
          const positions=Object.entries(catalog.references).filter(([,id])=>id===file.id).map(([slot])=>usage(slot)).filter(Boolean);
          const download=pdf&&<PrivatePdfDownload scope={workspace.scope} asset={file} label={t('下载','Download')} buttonClass="media-button"/>;
          return <MediaDirectoryRow key={file.id} file={file} positions={positions}
            thumbnail={<span className="media-thumbnail"><PreviewIcon kind="file"/></span>}
            detail={localType[assetMime(file.kind)]+' · '+displaySize(file.size,locale)
              +(file.state==='pending'?' · '+t('待验证','Awaiting verification'):file.state==='failed'?' · '+t('失败','Failed'):'')}>
            {file.state==='ready'&&workspace.scope&&<>
              {pdf&&share&&<ShareFileLink id={file.id} name={file.name}/>}
              <NativePreviewButton scope={workspace.scope} asset={file} label={t('查看','View')} download={download}/>
              {download}
            </>}
          </MediaDirectoryRow>;
        })}</ul>:<MediaDirectoryEmpty hasFiles={files.length>0}/>}
      </>}/>}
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
  return <MediaFilePicker accept={localFileAccept(kind)} label={label} primary={primary}
    disabled={workspace.notice==='checking'} onSelect={file=>void workspace.upload(kind,file,slot,retry)}/>;
}

function MediaFilePicker({accept,label,primary,disabled,onSelect}:{
  accept:string;label:string;primary:boolean;disabled:boolean;onSelect:(file:File)=>void;
}){
  const field=useRef<HTMLInputElement>(null);
  return <>
    <button type="button" className={primary?'media-button media-button-primary':'media-button'} disabled={disabled}
      onClick={event=>{if(accept===photoAccept)event.stopPropagation();field.current?.click();}}>{label}</button>
    <input className="media-file-input" type="file" ref={field} hidden disabled={disabled} accept={accept} aria-label={label}
      onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)onSelect(file);
        event.currentTarget.value='';
      }}/>
  </>;
}

function LocalLibraryPicker({workspace,slot,title,kind,selected,disabled}:{
  workspace:LocalWorkspace;slot:string;title:string;kind:AssetKind;selected?:string;disabled:boolean;
}){
  return <MediaLibraryPicker title={title} options={workspace.catalog.files.filter(file=>localFileFitsSlot(file.kind,kind))}
    selected={selected} disabled={disabled} onSelect={id=>workspace.assign(slot,id)}
    thumbnail={file=><MediaThumbnail workspace={workspace} file={file} deferred/>}/>;
}

function MediaLibraryPicker<File extends DisplayAsset>({title,options,selected,disabled,onSelect,thumbnail}:{
  title:string;options:readonly File[];selected?:string;disabled:boolean;onSelect:(id:string)=>void;thumbnail:(file:File)=>ReactNode;
}){
  const {t,locale}=useAssetCopy(),dialog=useFileDialog();
  const label=t('从素材库选择','Choose from library');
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
        onClick={()=>{onSelect(file.id);dialog.close();}}>
        {thumbnail(file)}
        <span className="media-file-copy"><strong title={file.name}>{file.name}</strong>
          <small>{localType[file.state==='local'?file.mime:assetMime(file.kind)]} · {displaySize(file.size,locale)}</small></span>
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
  return <MediaSlotLayout slot={slot} title={title} portrait={portrait}
    thumbnail={<MediaThumbnail workspace={workspace} file={file} initials={portrait?initials??'':undefined}/>}
    detail={<>
      {file?<><strong title={file.name}>{file.name}</strong>
        <small>{localType[file.mime]} · {displaySize(file.size,locale)}</small></>:
        (pdf||project)&&<small>{pdf?t('尚未选择文件','No file selected'):t('尚未关联图片','No image assigned')}</small>}
      {!file&&!project&&(pdf?<small className="media-format">{t('静态 PDF · 20 MiB · 最多 20 页','Static PDF · 20 MiB · Up to 20 pages')}</small>:<ImageLimits/>)}
    </>}>
    <MediaSlotActions project={project} pdf={pdf} hasFile={!!file} actions={<>
      {pick}{library}
      {project&&file&&<LocalImagePreviewButton asset={file} lifetime={workspace.lifetime}
        download={download} label={t('查看图片','View image')}/>}
      {remove}
    </>}>
      {pdf&&file&&<><LocalPdfPreviewButton id={file.id} name={file.name} lifetime={workspace.lifetime} download={download}/>{download}</>}
    </MediaSlotActions>
  </MediaSlotLayout>;
}

function MediaSlotLayout({slot,title,portrait,thumbnail,detail,assetId,children}:{slot:string;title:string;portrait:boolean;
  thumbnail:ReactNode;detail:ReactNode;assetId?:string;children:ReactNode}){
  return <section className={'media-slot'+(portrait?' media-slot-portrait':'')} aria-label={title} data-media-slot={slot} data-asset-id={assetId}>
    <div className="media-slot-identity">{thumbnail}
      <div className="media-file-copy"><h3>{title}</h3>{detail}</div>
    </div>
    {children}
  </section>;
}

function MediaSlotActions({project,pdf,hasFile,actions,children}:{project:boolean;pdf:boolean;hasFile:boolean;
  actions:ReactNode;children:ReactNode}){
  const {t}=useAssetCopy();
  return <div className="media-slot-actions">
    {children}
    {(project||pdf&&hasFile)?<MediaMenu label={project?(hasFile?t('管理图片','Manage image'):t('添加项目图片','Add project image')):
      t('更多操作','More actions')}>{actions}</MediaMenu>:actions}
  </div>;
}

function ShareFileLink({id,name}:{id:string;name:string}){
  const {t}=useAssetCopy();
  const label=t('分享','Share');
  return <WorkspaceLink className="media-button" href={'/dashboard/shares?asset='+id} aria-label={label+' · '+name}>{label}</WorkspaceLink>;
}

function LocalFilesWorkspace({scope,workspace,projects,initials}:{
  scope?:string;workspace?:LocalWorkspace;projects:readonly ProjectDraft[];initials?:string;
}){
  const {t,locale,labels}=useAssetCopy();
  const [filter,setFilter]=useState<FileFilter>('all');
  const records=projects.filter(row=>row.clientId.startsWith('local-')&&workspace?.catalog.projectIds.includes(row.clientId.slice(6)));
  const names=new Map(records.map((row,index)=>[row.clientId.slice(6),row.translations[locale]?.title?.trim()||
    row.translations[locale==='zh'?'en':'zh']?.title?.trim()||t('项目','Project')+' '+(index+1)]));
  const usage=(slot:string)=>slot.startsWith('project:')?names.get(slot.slice(8)):labels[slot as 'avatar'|'pdf-zh'|'pdf-en'];
  const files=workspace?.catalog.files??[];
  const shown=files.filter(asset=>filter==='all'||isLocalPdf(asset.kind)===(filter==='pdf'));
  return <div className="private-assets-workspace media-workspace">
    <MediaHeading><FileExperienceControls scope={scope}/></MediaHeading>
    {workspace&&<>
      <AssetNotice workspace={workspace}/>
      <MediaSections
        portrait={<LocalAssetSlot workspace={workspace} slot="avatar" initials={initials}/>}
        resumes={<><LocalAssetSlot workspace={workspace} slot="pdf-zh"/><LocalAssetSlot workspace={workspace} slot="pdf-en"/></>}
        projects={records.length?records.map(row=>{
          const id=row.clientId.slice(6);
          return <LocalAssetSlot key={id} workspace={workspace} slot={'project:'+id} heading={names.get(id)}/>;
        }):undefined}
        imageLimits={<ImageLimits/>}
        library={<>
          <MediaDirectoryHeading summary={<>{files.length} / {maxFiles} {t('个文件','files')} · {displaySize(workspace.bytes,locale)} / {displaySize(localStorageLimit,locale)}</>}>
            <MediaMenu label={t('添加素材','Add to library')}>
              <LocalFilePicker workspace={workspace} kind="image" label={t('添加图片','Add image')}/>
              <LocalFilePicker workspace={workspace} kind="pdf" label={t('添加 PDF 文件','Add PDF file')}/>
            </MediaMenu>
            <FileFilterMenu filter={filter} onChange={setFilter}/>
            <MediaMenu compact label={t('本地文件管理','Manage local files')}>
              <FileConfirmation label={t('清除本地文件','Clear local files')}
                title={t('清除全部本地文件？','Clear all local files?')}
                description={t('将清除当前浏览器中的全部本地文件、添加失败记录和相关引用。','This removes all local files, failed additions, and their references from this browser.')}
                confirmLabel={t('确认清除','Clear all')} onConfirm={workspace.clear}/>
              <button className="media-button" type="button" onClick={workspace.end}>{t('结束本地文件会话','End local file session')}</button>
            </MediaMenu>
          </MediaDirectoryHeading>
        {shown.length?<ul className="private-assets-list media-file-list">{shown.map(file=>{
          const slots=Object.entries(workspace.catalog.references).filter(([,id])=>id===file.id).map(([slot])=>slot);
          const positions=slots.map(slot=>usage(slot)??t('项目图片','Project image'));
          const download=<PrivatePdfDownload asset={file} lifetime={workspace.lifetime} label={t('下载','Download')} buttonClass="media-button"/>;
          return <MediaDirectoryRow key={file.id} file={file} positions={positions}
            thumbnail={<MediaThumbnail workspace={workspace} file={file} deferred/>}
            detail={localType[file.mime]+' · '+displaySize(file.size,locale)}>
              {isLocalPdf(file.kind)&&<button type="button" className="media-button" disabled aria-describedby="local-pdf-share-state">
                {t('分享','Share')}
              </button>}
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
          </MediaDirectoryRow>;
        })}</ul>:<MediaDirectoryEmpty hasFiles={files.length>0}/>}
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
        {files.some(file=>isLocalPdf(file.kind))&&<p className="media-empty" id="local-pdf-share-state">{t('本地 PDF 保留在此浏览器。正式分享须等上传和验证服务开放后才能使用。','Local PDFs stay in this browser. Sharing them requires the online upload and verification service.')}</p>}
      </>}/>
    </>}
    <footer className="media-licenses"><a href={decoderNotices} download="heif-decoder-licenses.txt">
      {t('开源软件许可','Open-source licenses')}
    </a></footer>
  </div>;
}
