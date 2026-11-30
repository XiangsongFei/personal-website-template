'use client';

import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {filename,pdfLimit} from '../../lib/assets/contract';
import {pdfDownloadName,recipientPdfPath,shareTokenPattern,utcInstant} from '../../lib/pdf-share/contract';
import {PdfPreviewDialog} from './local-pdf-preview';
import {useUiLocale} from './ui-locale';
import './private-assets.css';
import './pdf-share.css';

export function formatShareTime(value:string,locale:string,zone?:string){
  return new Date(value).toLocaleString(locale==='zh'?'zh-CN':'en',{
    timeZone:zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short',
  });
}

export type SharedPdf={name:string;expiresAt:string;load:(signal:AbortSignal)=>Promise<Blob>};
export function saveSharePdf(blob:Blob,name:string){
  const source=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=source;link.download=pdfDownloadName(name);
  document.body.appendChild(link);link.click();link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(source),750);
}

export function ShareViewerHeading({expiresAt,example=false}:{expiresAt:string;example?:boolean}){
  const {locale}=useUiLocale(),zh=locale==='zh';
  return <div className="pdf-share-viewer-meta">
    <span className="pdf-share-brand">Example CV</span>
    <span>{example?(zh?'接收方示例':'Recipient example'):(zh?'限时分享':'Time-limited share')}</span>
    <small>{zh?'失效':'Expires'} · <time dateTime={expiresAt}>{formatShareTime(expiresAt,locale)}</time></small>
  </div>;
}

export function PdfShareDocument({file,lifetime,onUnavailable}:{file:SharedPdf;lifetime:AbortController;onUnavailable?:()=>void}){
  const {locale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const [opened,show]=useState<{bytes:Blob;controller:AbortController}>();
  const [loading,setLoading]=useState(false);
  const viewButton=useRef<HTMLButtonElement>(null);
  const read=useCallback(()=>opened?.bytes,[opened]);
  const dismiss=useCallback(()=>{
    opened?.controller.abort();show(undefined);
    if(!lifetime.signal.aborted)viewButton.current?.focus();
  },[lifetime,opened]);
  useEffect(()=>{
    function clear(){show(undefined);setLoading(false);}
    lifetime.signal.addEventListener('abort',clear,{once:true});
    return ()=>lifetime.signal.removeEventListener('abort',clear);
  },[lifetime]);
  async function access(preview:boolean){
    if(loading||lifetime.signal.aborted)return;
    setLoading(true);
    const controller=new AbortController(),signal=AbortSignal.any([lifetime.signal,controller.signal]);
    try{
      const bytes=await file.load(signal);
      signal.throwIfAborted();
      if(preview)show({bytes,controller});
      else saveSharePdf(bytes,file.name);
    }catch{
      if(!signal.aborted){dismiss();onUnavailable?.();}
    }finally{if(!lifetime.signal.aborted)setLoading(false);}
  }
  const download=<button type="button" className="media-button media-button-primary" disabled={loading}
    onClick={()=>void access(false)}>{text('下载 PDF','Download PDF')}</button>;
  return <div className="pdf-share-document">
    <div className="pdf-share-document-details">
      <strong>{file.name}</strong>
      <p>{text('失效时间','Expires')} <time dateTime={file.expiresAt}>{formatShareTime(file.expiresAt,locale)}</time></p>
    </div>
    <div className="pdf-share-actions">
      <button ref={viewButton} type="button" className="media-button" aria-haspopup="dialog" disabled={loading}
        onClick={()=>void access(true)}>{text('查看 PDF','View PDF')}</button>
      {download}
    </div>
    {opened&&<PdfPreviewDialog name={file.name} lifetime={opened.controller} read={read} dismiss={dismiss} download={download}
      shareHeading={<ShareViewerHeading expiresAt={file.expiresAt}/>}/>}
  </div>;
}

export function PdfShareRecipient(){
  const {locale,setLocale}=useUiLocale();
  const text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const token=useRef<string|null|undefined>(undefined);
  const active=useRef<AbortController|null>(null);
  const [result,setResult]=useState<{file:SharedPdf;lifetime:AbortController}>();
  const [visit,setVisit]=useState(0);
  const [status,setStatus]=useState<'loading'|'available'|'unavailable'|'ended'>('loading');
  useLayoutEffect(()=>{
    const adopt=()=>{
      const key=window.location.hash.slice(1);
      // Keep framework navigation state, but remove the fragment from this
      // history entry before any request carries the secret in a header.
      if(window.location.hash)window.history.replaceState(window.history.state,'',window.location.pathname);
      token.current=shareTokenPattern.test(key)?key:null;
    };
    if(token.current===undefined)adopt();
    const update=()=>{
      active.current?.abort();adopt();setResult(undefined);setStatus('loading');setVisit(value=>value+1);
    };
    window.addEventListener('hashchange',update);
    return ()=>window.removeEventListener('hashchange',update);
  },[]);
  useEffect(()=>{
    const lifetime=new AbortController();
    active.current=lifetime;
    const credential=token.current;
    let expiryTimer:number|undefined;
    const clear=()=>{token.current=null;lifetime.abort();setResult(undefined);setStatus('unavailable');};
    function watchExpiry(expiresAt:string){
      const remaining=Date.parse(expiresAt)-Date.now();
      if(lifetime.signal.aborted)return;
      if(remaining>0){
        expiryTimer=window.setTimeout(()=>watchExpiry(expiresAt),Math.min(remaining,2_147_483_647));
        return;
      }
      token.current=null;lifetime.abort();setResult(undefined);setStatus('ended');
    }
    window.addEventListener('pagehide',clear);
    const call=(method:string,signal:AbortSignal)=>{
      if(!credential||token.current!==credential)throw Error('SHARE_UNAVAILABLE');
      return fetch(recipientPdfPath,{method,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        signal,headers:{Authorization:'Bearer '+credential}});
    };
    async function read(){
      try{
        const head=await call('HEAD',lifetime.signal);
        if(lifetime.signal.aborted)return;
        if(!head.ok){setStatus(head.status===410?'ended':'unavailable');token.current=null;return;}
        const name=filename(decodeURIComponent(head.headers.get('x-pdf-name')??''));
        const expiresAt=head.headers.get('x-share-expires');
        if(!name||!utcInstant(expiresAt)||Date.parse(expiresAt)<=Date.now())throw Error('SHARE_UNAVAILABLE');
        setResult({lifetime,file:{name,expiresAt,load:async signal=>{
          const response=await call('GET',signal);
          if(!response.ok||response.headers.get('content-type')!=='application/pdf'||
            response.headers.get('x-share-expires')!==expiresAt)throw Error('SHARE_UNAVAILABLE');
          const data=await response.blob();
          if(!data.size||data.size>pdfLimit)throw Error('SHARE_UNAVAILABLE');
          return data;
        }}});
        setStatus('available');watchExpiry(expiresAt);
      }catch{if(!lifetime.signal.aborted){token.current=null;setStatus('unavailable');}}
    }
    void read();
    return ()=>{window.removeEventListener('pagehide',clear);window.clearTimeout(expiryTimer);lifetime.abort();};
  },[visit]);
  return <main className="pdf-share-receiver">
    <header><span className="pdf-share-brand">Example CV</span><div className="pdf-share-language" role="group" aria-label={text('界面语言','Language')}>
      <button type="button" aria-pressed={locale==='zh'} onClick={()=>setLocale('zh')}>中文</button>
      <button type="button" aria-pressed={locale==='en'} onClick={()=>setLocale('en')}>English</button>
    </div></header>
    <div className="pdf-share-receiver-heading"><h1>{text('分享的简历','Shared résumé')}</h1>
      <p>{text('此 PDF 由分享者提供，仅可在链接有效期内访问。','The sender has shared this PDF for a limited time.')}</p></div>
    {result&&status==='available'?<PdfShareDocument file={result.file} lifetime={result.lifetime} onUnavailable={()=>{
      token.current=null;result.lifetime.abort();setResult(undefined);setStatus('unavailable');
    }}/>:<div role="status" className="pdf-share-status">
      {status==='loading'?text('正在验证分享链接…','Checking the share link…'):
        status==='ended'?text('此分享已过期或被撤销。','This share has expired or been revoked.'):
          text('此链接无法访问。请向分享者索取新链接。','This link is unavailable. Ask the sender for a new link.')}
    </div>}
  </main>;
}
