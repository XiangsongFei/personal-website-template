'use client';

import {useCallback,useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {
  assetId,assetLimit,assetMime,filesPath,filename,isPdf,parseCatalog,parseReceipt,slotKind,
  type Asset,type AssetKind,type Catalog,
} from '../../lib/assets/contract';
import {announceFileReferenceChange} from '../../lib/assets/reference-change';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {assignExperienceFile,clearFileExperience,experienceBlob,experienceProjectIds,experienceUrl,
  readFileExperience,releaseExperienceUrl,selectExperienceFile,startFileExperience,subscribeFileExperience,type ExperienceAsset} from '../../lib/assets/local-experience';
import {reloadInvalidWorkspace,useWorkspaceSnapshot} from './workspace-draft';
import {useUiLocale} from './ui-locale';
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
  if(real)return remote;
  if(!experience||!scope||!local)return;
  return {
    mode:'experience' as const, scope:undefined, lifetime:local.lifetime, notice:local.notice,pending:undefined,
    checkingSlot:local.checkingSlot,
    catalog:{files:Array.from(local.files.values(),entry=>entry.asset),projectIds,
      references:Object.fromEntries(Object.entries(local.references)
        .filter(([slot])=>!slot.startsWith('project:')||projectIds.includes(slot.slice(8)))),
      capabilities:{png:true,pdf:true}},
    assign:(slot:string,id:string|null)=>assignExperienceFile(scope,slot,id,projectIds),
    async upload(kind:AssetKind,file:File,slot?:string){
      const id=await selectExperienceFile(scope,kind,file,slot);
      if(id&&slot)assignExperienceFile(scope,slot,id,projectIds);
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

export function FileExperienceControls({scope,active}:{scope:string|undefined;active:boolean}){
  const {t}=useAssetCopy();
  const verification=useRef<AbortController|undefined>(undefined);
  const [checking,setChecking]=useState(false);
  useEffect(()=>{
    const abort=()=>verification.current?.abort();
    const stop=watchAccountSession(abort,true);
    return ()=>{stop();abort();};
  },[scope]);
  async function start(){
    if(!scope||verification.current)return;
    const request=new AbortController();
    verification.current=request;
    setChecking(true);
    try{
      const response=await fetch('/dashboard/files',{method:'HEAD',cache:'no-store',redirect:'manual',
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
      if(request.signal.aborted)return;
      if(response.ok&&response.headers.get(workspaceScopeHeader)===scope)startFileExperience(scope);
      else reloadInvalidWorkspace();
    }catch{
      if(!request.signal.aborted)reloadInvalidWorkspace();
    }finally{
      if(verification.current===request){
        verification.current=undefined;
        setChecking(false);
      }
    }
  }
  if(!scope)return null;
  return <div className="private-assets-notice">
    {active?<><p>{t('本地体验模式，文件不会上传至服务器，刷新后体验数据可能清除。',
      'Local experience mode. Files stay in this browser and may be cleared on refresh.')}</p>
      <button className="dashboard-action" type="button" onClick={()=>{clearFileExperience();startFileExperience(scope);}}>{t('清除体验文件','Clear local files')}</button>
      <button className="dashboard-action" type="button" onClick={clearFileExperience}>{t('退出体验','Exit experience')}</button>
    </>:<button className="dashboard-action" type="button" disabled={checking} onClick={()=>void start()}>
      {checking?t('正在核对工作区…','Checking workspace…'):t('进入本地文件体验','Start local file experience')}
    </button>}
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

export function PrivateAssetImage({scope,asset,lifetime,alt,fallback=null}:{scope:string|undefined;asset:DisplayAsset|undefined;lifetime?:AbortController;alt:string;fallback?:ReactNode}){
  const [source,setSource]=useState<{key:string;url:string}>();
  const id=asset?.id, size=asset?.size, state=asset?.state, kind=asset?.kind;
  const key=id&&state==='local'&&lifetime?'local:'+id:scope&&id?scope+':'+id:undefined;
  useEffect(()=>{
    if(!id||!key||!kind||isPdf(kind))return;
    if(state==='local'){
      if(!lifetime)return;
      const blob=experienceBlob(lifetime,id);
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
  // eslint-disable-next-line @next/next/no-img-element -- The optimizer must never fetch a private object.
  return source&&source.key===key&&!lifetime?.signal.aborted?<img className="private-asset-image" src={source.url} alt={alt} onError={()=>setSource(undefined)}/>:fallback;
}

export function PrivatePdfDownload({scope,asset,lifetime,label}:{scope?:string;asset:DisplayAsset;lifetime?:AbortController;label:string}){
  const {t}=useAssetCopy();
  const [notice,setNotice]=useState(false);
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>{
    const stop=watchAccountSession(()=>active.current?.abort());
    return ()=>{stop?.();active.current?.abort();};
  },[scope,asset.id]);
  function saveUrl(url:string,release:()=>void){
    const link=document.createElement('a');
    link.href=url;link.download=asset.name.toLowerCase().endsWith('.pdf')?asset.name:'resume.pdf';
    link.click();
    window.setTimeout(release,1000);
  }
  async function download(){
    if(asset.state==='local'){
      if(!lifetime)return;
      const blob=experienceBlob(lifetime,asset.id);
      const url=blob&&experienceUrl(lifetime,blob.slice(0,blob.size,'application/octet-stream'));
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
  return <span><button type="button" className="dashboard-action" onClick={()=>void download()}>{label}</button>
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
      selected:t('文件已加入本地体验','File added to the local experience'),
      invalid:t('文件格式无效或超过大小、页数限制','Invalid file or size or page limit exceeded'),
      full:t('体验文件已达到数量或内存限制，请清除后重试','Local file or memory limit reached. Clear the files to try again.'),
    }[workspace.notice];
    return message?<p role="status" className="private-assets-notice">{message}</p>:null;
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

function UploadFile({workspace,kind,slot}:{workspace:AssetWorkspace;kind:AssetKind;slot?:string}){
  const {t,labels}=useAssetCopy();
  const capabilities=workspace.catalog?.capabilities;
  const enabled=!!capabilities&&(isPdf(kind)?capabilities.pdf:capabilities.png);
  const action=workspace.mode==='experience'?t('选择','Choose'):t('上传','Upload');
  return <label className="private-assets-upload">{action} {labels[kind]}
    <span>{isPdf(kind)?t('静态 PDF · 5 MiB · 最多 20 页','Static PDF · 5 MiB · Up to 20 pages'):'PNG · 64 KiB'}</span>
    <input type="file" accept={assetMime(kind)} aria-label={action+' '+labels[kind]}
      disabled={!enabled||!!workspace.pending||workspace.notice==='checking'} onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void workspace.upload(kind,file,slot);
        event.currentTarget.value='';
      }}/>
  </label>;
}

export function AssetSlot({workspace,slot}:{workspace:AssetWorkspace;slot:string}){
  const {t,labels}=useAssetCopy();
  const kind=slotKind(slot);
  if(!kind)return null;
  if(kind==='image'&&!workspace.catalog?.projectIds.includes(slot.slice(8)))return <p>{t('保存项目后可关联图片。','Save the project before attaching an image.')}</p>;
  const file=referencedAsset(workspace,slot);
  const local=workspace.mode==='experience';
  const changing=!!workspace.pending||local&&workspace.checkingSlot===slot;
  const lifetime=experienceLifetime(workspace);
  const options=workspace.catalog?.files.filter(asset=>(asset.state==='ready'||asset.state==='local')&&asset.kind===kind)??[];
  return <section className="private-assets-slot" aria-label={labels[kind]}>
    <h3>{labels[kind]}</h3>
    {local&&file&&isPdf(kind)&&<span>{file.name} · {file.size} B</span>}
    {file&&!isPdf(kind)&&<PrivateAssetImage key={file.id} scope={workspace.scope} lifetime={lifetime} asset={file} alt={file.name}/>}
    {file&&isPdf(kind)&&(workspace.scope||local)&&<PrivatePdfDownload scope={workspace.scope} lifetime={lifetime} asset={file} label={local?t('下载本地文件','Download local file'):t('私有下载','Private download')}/>}
    <label>{local?t('选择体验文件','Choose a local file'):t('选择已验证文件','Choose a verified file')}
      <select value={file?.id??''} disabled={!workspace.catalog||changing||(!options.length&&!file)}
        onChange={event=>void workspace.assign(slot,event.target.value||null)}>
        <option value="">{t('无引用','No reference')}</option>
        {options.map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label>
    {file&&<button type="button" className="dashboard-action" disabled={changing}
      onClick={()=>void workspace.assign(slot,null)}>{t('移除引用','Remove reference')}</button>}
    <UploadFile workspace={workspace} kind={kind} slot={slot}/>
  </section>;
}

export function FilesWorkspace({scope,enabled,experience}:{scope:string|undefined;enabled:boolean;experience:boolean}){
  const projects=useWorkspaceSnapshot()?.draft.projects??[];
  const projectIds=experienceProjectIds(projects);
  const workspace=useAssetWorkspace(scope,enabled,experience,projectIds);
  const local=workspace?.mode==='experience';
  const lifetime=experienceLifetime(workspace);
  const [inspecting,inspect]=useState<string>();
  const {t,locale,labels}=useAssetCopy();
  return <div className="private-assets-workspace">
    <h1>{t('文件与媒体','Files & media')}</h1>
    {experience&&<FileExperienceControls scope={scope} active={local}/>}
    {workspace&&<>
      <AssetNotice workspace={workspace}/>
      <div className="private-assets-grid">
        <AssetSlot workspace={workspace} slot="avatar"/>
        <AssetSlot workspace={workspace} slot="pdf-zh"/>
        <AssetSlot workspace={workspace} slot="pdf-en"/>
        <section className="private-assets-slot"><h3>{labels.image}</h3><UploadFile workspace={workspace} kind="image"/></section>
      </div>
      {local&&projectIds.map(id=><div key={id}>
        <p>{projects.find(row=>row.clientId==='local-'+id)?.translations[locale]?.title||t('本地项目','Local project')}</p>
        <AssetSlot workspace={workspace} slot={'project:'+id}/>
      </div>)}
      <ul className="private-assets-list">{workspace.catalog?.files.map(asset=><li key={asset.id}>
        <strong>{asset.name}</strong> <span>{labels[asset.kind]} · {asset.size} B · {
          {local:t('本地体验','Local experience'),ready:t('可用','Ready'),pending:t('待验证','Awaiting verification'),failed:t('失败','Failed')}[asset.state]}</span>
        <span>{Object.values(workspace.catalog?.references??{}).includes(asset.id)?t('已被当前草稿引用','Referenced by current draft'):t('未被当前草稿引用','No current draft reference')}</span>
        {(asset.state==='ready'||asset.state==='local')&&(workspace.scope||local)&&(isPdf(asset.kind)
          ?<PrivatePdfDownload scope={workspace.scope} lifetime={lifetime} asset={asset} label={local?t('下载本地文件','Download local file'):t('私有下载','Private download')}/>
          :<div>
            <button type="button" className="dashboard-action" aria-expanded={inspecting===asset.id}
              aria-label={t('查看图片','View image')+' '+asset.name}
              onClick={()=>inspect(current=>current===asset.id?undefined:asset.id)}>{t('查看图片','View image')}</button>
            {inspecting===asset.id&&<PrivateAssetImage scope={workspace.scope} lifetime={lifetime} asset={asset} alt={asset.name}/>}
          </div>)}
      </li>)}</ul>
    </>}
  </div>;
}
