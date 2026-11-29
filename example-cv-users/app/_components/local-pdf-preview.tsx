'use client';

import {useCallback,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {experienceBlob} from '../../lib/assets/local-experience';
import type {openLocalPdf} from '../../lib/assets/local-pdf-renderer';
import {useUiLocale} from './ui-locale';
import './local-pdf-preview.css';

type Reader=Awaited<ReturnType<typeof openLocalPdf>>;
type Zoom='page'|'width'|'75'|'100'|'125'|'150'|'200';
const maxPagePixels=4_000_000;

export function LocalPdfPreviewButton({id,name,lifetime,download}:{
  id:string;name:string;lifetime:AbortController;download:ReactNode;
}){
  const {locale}=useUiLocale();
  const trigger=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  const dismiss=useCallback(()=>{
    setOpen(false);
    if(!lifetime.signal.aborted)trigger.current?.focus();
  },[lifetime]);
  return <>
    <button className="media-button" ref={trigger} type="button" aria-haspopup="dialog"
      aria-label={(locale==='zh'?'查看 PDF：':'View PDF: ')+name} onClick={()=>setOpen(true)}>
      {locale==='zh'?'查看':'View'}
    </button>
    {open&&<PdfDialog id={id} name={name} lifetime={lifetime} dismiss={dismiss} download={download}/>}
  </>;
}

function PdfDialog({id,name,lifetime,dismiss,download}:{
  id:string;name:string;lifetime:AbortController;dismiss:()=>void;download:ReactNode;
}){
  const {locale}=useUiLocale(), text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const title=useId();
  const dialog=useRef<HTMLDialogElement>(null), closeButton=useRef<HTMLButtonElement>(null);
  const pane=useRef<HTMLDivElement>(null), canvas=useRef<HTMLCanvasElement>(null);
  const [reader,setReader]=useState<Reader>();
  const [failed,setFailed]=useState(false);
  const [painted,setPainted]=useState<string>();
  const [page,setPage]=useState(1);
  const [zoom,setZoom]=useState<Zoom>('page');
  const [area,setArea]=useState({width:0,height:0});
  const previousPaint=useRef<Promise<void>>(Promise.resolve());
  const key=page+':'+zoom+':'+area.width+':'+area.height;
  const close=useCallback(()=>{dialog.current?.close();dismiss();},[dismiss]);

  useEffect(()=>{
    const node=dialog.current,viewport=pane.current;
    if(!node||!viewport)return;
    node.showModal();
    closeButton.current?.focus();
    const observer=new ResizeObserver(()=>{
      const width=viewport.clientWidth,height=viewport.clientHeight;
      setArea(current=>current.width===width&&current.height===height?current:{width,height});
    });
    observer.observe(viewport);
    return ()=>{observer.disconnect();node.close();};
  },[]);

  useEffect(()=>{
    const controller=new AbortController();
    const stop=()=>{controller.abort();close();};
    lifetime.signal.addEventListener('abort',stop,{once:true});
    const timer=window.setTimeout(()=>{
      if(!controller.signal.aborted){setFailed(true);controller.abort();}
    },12_000);
    let opened:Reader|undefined;
    async function load(){
      try{
        const blob=experienceBlob(lifetime,id,'pdf-preview');
        if(!blob)throw Error('PDF unavailable');
        const {openLocalPdf}=await import('../../lib/assets/local-pdf-renderer');
        opened=await openLocalPdf(blob,controller.signal);
        if(controller.signal.aborted)opened.close();
        else setReader(opened);
      }catch{
        if(!controller.signal.aborted)setFailed(true);
      }finally{window.clearTimeout(timer);}
    }
    void load();
    return ()=>{
      lifetime.signal.removeEventListener('abort',stop);
      window.clearTimeout(timer);
      controller.abort();
      opened?.close();
    };
  },[close,id,lifetime]);

  useEffect(()=>{
    const element=canvas.current;
    if(failed||!reader||!element||!area.width||!area.height)return;
    const controller=new AbortController();
    let cancel:()=>void=()=>{};
    const wait=window.setTimeout(()=>{
      controller.abort();
      cancel();
      reader.close();
      element.width=element.height=0;
      setFailed(true);
    },12_000);
    const job=previousPaint.current.then(async()=>{
      if(controller.signal.aborted)return;
      const pdfPage=await reader.document.getPage(page);
      try{
        if(controller.signal.aborted)return;
        const natural=pdfPage.getViewport({scale:1});
        if(!Number.isFinite(natural.width)||!Number.isFinite(natural.height)||natural.width<=0||natural.height<=0)
          throw Error('PDF dimensions');
        const widthScale=(area.width-28)/natural.width,heightScale=(area.height-28)/natural.height;
        const input=zoom==='page'?Math.min(widthScale,heightScale):zoom==='width'?widthScale:Number(zoom)/100;
        const scale=Math.min(Math.max(input,.001),4096/natural.width,4096/natural.height);
        const viewport=pdfPage.getViewport({scale});
        const ratio=Math.min(window.devicePixelRatio||1,2,4096/viewport.width,4096/viewport.height,
          Math.sqrt(maxPagePixels/(viewport.width*viewport.height)));
        element.width=Math.max(1,Math.floor(viewport.width*ratio));
        element.height=Math.max(1,Math.floor(viewport.height*ratio));
        element.style.width=viewport.width+'px';
        element.style.height=viewport.height+'px';
        const task=pdfPage.render({canvas:element,viewport,transform:[ratio,0,0,ratio,0,0],annotationMode:reader.annotationMode});
        cancel=()=>task.cancel();
        await task.promise;
        if(!controller.signal.aborted)setPainted(key);
      }finally{pdfPage.cleanup();}
    }).catch(()=>{
      if(!controller.signal.aborted){reader.close();element.width=element.height=0;setFailed(true);}
    }).finally(()=>window.clearTimeout(wait));
    previousPaint.current=job;
    return ()=>{controller.abort();cancel();window.clearTimeout(wait);};
  },[area.height,area.width,failed,key,page,reader,zoom]);

  useEffect(()=>{const element=canvas.current;return ()=>{if(element)element.width=element.height=0;};},[]);
  const total=reader?.document.numPages??0;

  return <dialog ref={dialog} className="local-pdf-dialog" aria-labelledby={title}
    onCancel={event=>{event.preventDefault();close();}}>
    <header className="local-pdf-heading">
      <h2 id={title}>{name}</h2>
      <button ref={closeButton} className="media-button" type="button" onClick={close}>{text('关闭','Close')}</button>
    </header>
    <div className="local-pdf-toolbar" aria-label={text('PDF 阅读操作','PDF reading controls')}>
      <button className="media-button" type="button" disabled={failed||page<=1}
        onClick={()=>{setPage(page-1);if(pane.current)pane.current.scrollTop=0;}}>{text('上一页','Previous')}</button>
      <span className="local-pdf-page" aria-live="polite">{page} / {total||'—'}</span>
      <button className="media-button" type="button" disabled={failed||page>=total}
        onClick={()=>{setPage(page+1);if(pane.current)pane.current.scrollTop=0;}}>{text('下一页','Next')}</button>
      <select className="media-select" aria-label={text('PDF 缩放','PDF zoom')} disabled={failed||!total}
        value={zoom} onChange={event=>setZoom(event.target.value as Zoom)}>
        <option value="page">{text('适应页面','Fit page')}</option>
        <option value="width">{text('适应宽度','Fit width')}</option>
        {[75,100,125,150,200].map(percent=><option key={percent} value={percent}>{percent}%</option>)}
      </select>
      {download}
    </div>
    <div className="local-pdf-pane" ref={pane}>
      {failed?<p role="alert">{text('此 PDF 无法预览。你仍可下载原文件。','This PDF could not be previewed. You can still download the original.')}</p>:
        painted!==key&&<p role="status">{text('正在读取页面…','Loading page…')}</p>}
      <canvas ref={canvas} aria-label={text('PDF 第 '+page+' 页','PDF page '+page)} hidden={failed||painted!==key}/>
    </div>
  </dialog>;
}
