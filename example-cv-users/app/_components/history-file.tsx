'use client';

import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import type {FileReference} from '../../lib/history/model';
import {renderSampleMedia,sampleMedia} from '../../lib/history/sample-media';
import {ImagePreviewDialog} from './local-image-preview';
import {PdfPreviewDialog} from './local-pdf-preview';
import {useUiLocale} from './ui-locale';

export const HistorySamples=createContext(false);
const acquireUrl=(blob:Blob)=>URL.createObjectURL(blob);
const releaseUrl=(url:string)=>URL.revokeObjectURL(url);

export function HistoryFile({file,label}:{file:FileReference;label?:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const sample=useContext(HistorySamples)?sampleMedia(file):undefined;
  const pdf=file.slot==='pdf-zh'||file.slot==='pdf-en';
  const [resource,setResource]=useState<{sample:NonNullable<typeof sample>;blob:Blob;url:string}>();
  const [failed,setFailed]=useState(false);
  const [viewer,setViewer]=useState<AbortController>();
  const trigger=useRef<HTMLButtonElement>(null);
  const current=sample&&resource?.sample===sample?resource:undefined;
  const read=useCallback(()=>current?.blob,[current]);
  const dismiss=useCallback(()=>{
    setViewer(undefined);
    trigger.current?.focus({preventScroll:true});
  },[]);
  useEffect(()=>()=>viewer?.abort(),[viewer]);
  useEffect(()=>{
    if(!sample)return;
    const controller=new AbortController();
    let url:string|undefined;
    void renderSampleMedia(sample,controller.signal).then(blob=>{
      if(controller.signal.aborted)return;
      url=acquireUrl(blob);
      setResource({sample,blob,url});
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>{controller.abort();if(url)releaseUrl(url);};
  },[sample]);
  const name=file.name;
  const download=current&&pdf?<a className="media-button" href={current.url} download={name}>
    {t('下载示例','Download sample')}
  </a>:null;
  return <div className={'history-file'+(pdf?' history-file-pdf':'')}>
    {label&&<strong>{label}</strong>}
    {current?<button ref={trigger} className="history-file-trigger" type="button" aria-haspopup="dialog"
      onClick={()=>setViewer(new AbortController())}>
      {pdf?<span aria-hidden="true" className="history-document-icon">PDF</span>:
        /* eslint-disable-next-line @next/next/no-img-element -- This URL holds a local synthetic image. */
        <img className="history-file-thumb" src={current.url} alt="" draggable={false}/>}
      <span>{name}</span>
    </button>:<span className="history-file-name">
      {pdf&&<span aria-hidden="true" className="history-document-icon">PDF</span>}{name}
    </span>}
    <span className="history-note">{t('文件版本','File version')} <code>{file.version}</code></span>
    {current?<span className="history-note">{t('示例文件','Sample file')}</span>:
      <span className="history-note">{sample&&!failed?t('正在准备示例预览…','Preparing sample preview…'):
        t('历史文件不可预览','Historical file preview unavailable')}</span>}
    {viewer&&current&&(pdf?
      <PdfPreviewDialog name={name} lifetime={viewer} read={read} dismiss={dismiss} download={download}/>:
      <ImagePreviewDialog name={name} mime="image/png" lifetime={viewer} read={read}
        acquire={acquireUrl} release={releaseUrl} dismiss={dismiss} download={null}/>)}
  </div>;
}
