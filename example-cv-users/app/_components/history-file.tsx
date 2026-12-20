'use client';

import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import type {FileReference} from '../../lib/history/model';
import {historyFilePin,readPinnedHistoryFile} from '../../lib/history/pinned-file.mjs';
import {renderSampleMedia,sampleMedia} from '../../lib/history/sample-media';
import {ImagePreviewDialog} from './local-image-preview';
import {PdfPreviewDialog} from './local-pdf-preview';
import {useUiLocale} from './ui-locale';

export const HistorySamples=createContext(false);
export const NamedHistoryFileScope=createContext<string|undefined>(undefined);
const acquireUrl=(blob:Blob)=>URL.createObjectURL(blob);
const releaseUrl=(url:string)=>URL.revokeObjectURL(url);

export function HistoryFile({file,label}:{file:FileReference;label?:string}){
  const {locale}=useUiLocale();
  const t=(zh:string,en:string)=>locale==='zh'?zh:en;
  const example=useContext(HistorySamples);
  const sample=example?sampleMedia(file):undefined;
  const scope=useContext(NamedHistoryFileScope);
  const pin=!example&&scope?historyFilePin(file):undefined;
  const identity=pin?JSON.stringify([scope,pin.assetId,pin.nativeVersion,pin.objectVersion,pin.sha256,pin.size,pin.mime]):null;
  const pdf=file.slot==='pdf-zh'||file.slot==='pdf-en';
  const [resource,setResource]=useState<{sample:NonNullable<typeof sample>;blob:Blob;url:string}>();
  const [failed,setFailed]=useState(false);
  const [viewer,setViewer]=useState<{controller:AbortController;identity:string|null}>();
  const trigger=useRef<HTMLButtonElement>(null);
  const current=sample&&resource?.sample===sample?resource:undefined;
  const read=useCallback((signal:AbortSignal)=>pin&&scope?readPinnedHistoryFile(file,{scope,signal}):current?.blob,
    [file,identity,scope,current]);
  const dismiss=useCallback(()=>{
    setViewer(undefined);
    trigger.current?.focus({preventScroll:true});
  },[]);
  useEffect(()=>()=>viewer?.controller.abort(),[viewer,identity]);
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
  const canOpen=!!(current||pin);
  const showing=canOpen&&viewer?.identity===identity?viewer.controller:undefined;
  return <div className={'history-file'+(pdf?' history-file-pdf':'')}>
    {label&&<strong>{label}</strong>}
    {canOpen?<button ref={trigger} className="history-file-trigger" type="button" aria-haspopup="dialog"
      onClick={()=>setViewer({controller:new AbortController(),identity})}>
      {pdf?<span aria-hidden="true" className="history-document-icon">PDF</span>:
        /* eslint-disable-next-line @next/next/no-img-element -- This URL holds a local synthetic image. */
        current&&<img className="history-file-thumb" src={current.url} alt="" draggable={false}/>}
      <span>{name}</span>
    </button>:<span className="history-file-name">
      {pdf&&<span aria-hidden="true" className="history-document-icon">PDF</span>}{name}
    </span>}
    <span className="history-note">{t('文件版本','File version')} <code>{file.version}</code></span>
    {current?<span className="history-note">{t('示例文件','Sample file')}</span>:pin?null:
      <span className="history-note">{sample&&!failed?t('正在准备示例预览…','Preparing sample preview…'):
        t('历史文件不可预览','Historical file preview unavailable')}</span>}
    {showing&&(pdf?
      <PdfPreviewDialog name={name} lifetime={showing} read={read} dismiss={dismiss} download={download}/>:
      <ImagePreviewDialog name={name} mime="image/png" lifetime={showing} read={read}
        acquire={acquireUrl} release={releaseUrl} dismiss={dismiss} download={null}/>)}
  </div>;
}
