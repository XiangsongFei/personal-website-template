'use client';

import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {
  assetId,assetLimit,assetMime,filesPath,filename,isPdf,parseCatalog,parseReceipt,slotKind,
  type Asset,type AssetKind,type Catalog,
} from '../../lib/assets/contract';
import {announceFileReferenceChange} from '../../lib/assets/reference-change';
import {watchAccountSession} from '../../lib/account/session-change';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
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
  return {scope:enabled&&visible?.catalog?scope:undefined,catalog:enabled?visible?.catalog:undefined,
    notice:enabled?visible?.notice:undefined,pending:visible?.pending,upload,assign,
    async refresh(){const signal=active.current?.signal;if(signal&&!signal.aborted)await load(signal);},
    check:()=>visible?.pending?submit('/operations/'+visible.pending,visible.pending,{},true):undefined};
}
export type AssetWorkspace=ReturnType<typeof usePrivateAssets>;

export type AssetProjection=Pick<AssetWorkspace,'scope'|'catalog'>;

export function referencedAsset(workspace:AssetProjection|undefined,slot:string){
  const catalog=workspace?.catalog;
  const id=catalog?.references[slot];
  return catalog?.files.find(file=>file.id===id&&file.state==='ready');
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

export function PrivateAssetImage({scope,asset,alt,fallback=null}:{scope:string|undefined;asset:Asset|undefined;alt:string;fallback?:ReactNode}){
  const [source,setSource]=useState<{key:string;url:string}>();
  const id=asset?.id, size=asset?.size, state=asset?.state, kind=asset?.kind;
  const key=scope&&id?scope+':'+id:undefined;
  useEffect(()=>{
    if(!scope||!id||!key||state!=='ready'||!kind||isPdf(kind))return;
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
  },[scope,id,state,size,kind,key]);
  // eslint-disable-next-line @next/next/no-img-element -- The optimizer must never fetch a private object.
  return source&&source.key===key?<img className="private-asset-image" src={source.url} alt={alt} onError={()=>setSource(undefined)}/>:fallback;
}

export function PrivatePdfDownload({scope,asset,label}:{scope:string;asset:Asset;label:string}){
  const {t}=useAssetCopy();
  const [notice,setNotice]=useState(false);
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>{
    const stop=watchAccountSession(()=>active.current?.abort());
    return ()=>{stop?.();active.current?.abort();};
  },[scope,asset.id]);
  async function download(){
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
      const link=document.createElement('a');
      link.href=url;link.download=asset.name.endsWith('.pdf')?asset.name:'resume.pdf';
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{if(!controller.signal.aborted)setNotice(true);}
  }
  return <span><button type="button" className="dashboard-action" onClick={()=>void download()}>{label}</button>
    {notice&&<span role="status"> {t('文件读取失败','File unavailable')}</span>}
  </span>;
}

function useAssetCopy(){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  return {t,labels:{avatar:t('头像','Portrait'),image:t('私有图片','Private image'),
    'pdf-zh':t('中文简历 PDF','Chinese résumé PDF'),'pdf-en':t('英文简历 PDF','English résumé PDF')}};
}

export function AssetNotice({workspace}:{workspace:AssetWorkspace}){
  const {t}=useAssetCopy();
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

function UploadFile({workspace,kind}:{workspace:AssetWorkspace;kind:AssetKind}){
  const {t,labels}=useAssetCopy();
  const capabilities=workspace.catalog?.capabilities;
  const enabled=!!capabilities&&(isPdf(kind)?capabilities.pdf:capabilities.png);
  return <label className="private-assets-upload">{t('上传','Upload')} {labels[kind]}
    <span>{isPdf(kind)?t('静态 PDF · 5 MiB','Static PDF · 5 MiB'):'PNG · 64 KiB'}</span>
    <input type="file" accept={assetMime(kind)} aria-label={t('上传','Upload')+' '+labels[kind]}
      disabled={!enabled||!!workspace.pending} onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void workspace.upload(kind,file);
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
  const options=workspace.catalog?.files.filter(asset=>asset.state==='ready'&&asset.kind===kind)??[];
  return <section className="private-assets-slot" aria-label={labels[kind]}>
    <h3>{labels[kind]}</h3>
    {file&&!isPdf(kind)&&<PrivateAssetImage key={file.id} scope={workspace.scope} asset={file} alt={file.name}/>}
    {file&&isPdf(kind)&&workspace.scope&&<PrivatePdfDownload scope={workspace.scope} asset={file} label={t('私有下载','Private download')}/>}
    <label>{t('选择已验证文件','Choose a verified file')}
      <select value={file?.id??''} disabled={!workspace.catalog||!!workspace.pending||(!options.length&&!file)}
        onChange={event=>void workspace.assign(slot,event.target.value||null)}>
        <option value="">{t('无引用','No reference')}</option>
        {options.map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label>
    {file&&<button type="button" className="dashboard-action" disabled={!!workspace.pending}
      onClick={()=>void workspace.assign(slot,null)}>{t('移除引用','Remove reference')}</button>}
    <UploadFile workspace={workspace} kind={kind}/>
  </section>;
}

export function FilesWorkspace({scope,enabled}:{scope:string|undefined;enabled:boolean}){
  const workspace=usePrivateAssets(scope,enabled);
  const [inspecting,inspect]=useState<string>();
  const {t,labels}=useAssetCopy();
  return <div className="private-assets-workspace">
    <h1>{t('文件与媒体','Files & media')}</h1>
    {!enabled?<p>{t('私人文件业务尚未开放。','Private files are unavailable.')}</p>:<>
      <AssetNotice workspace={workspace}/>
      <div className="private-assets-grid">
        <AssetSlot workspace={workspace} slot="avatar"/>
        <AssetSlot workspace={workspace} slot="pdf-zh"/>
        <AssetSlot workspace={workspace} slot="pdf-en"/>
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
