'use client';

import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {experienceBlob,experienceFileLifetime} from '../../lib/assets/local-experience';
import type {openLocalPdf} from '../../lib/assets/local-pdf-renderer';
import {captureScrollAnchor,restoreScrollAnchor,useViewerArea,useViewerGestures,ViewerDialog} from './media-viewer';
import {useUiLocale} from './ui-locale';
import './local-pdf-preview.css';
// Both asset management and recipient views import this component. Keep the
// shared styles here so RSC does not preload a removed CSS-only JS chunk.
import './private-assets.css';

type Reader=Awaited<ReturnType<typeof openLocalPdf>>;
type Size={width:number;height:number};
type Zoom='page'|'width'|number;
type PageLayout=Size&{page:number;scale:number};
const nearbyRasterTarget=3,maxPagePixels=4_000_000,maxTotalPagePixels=12_000_000;
const fixedZoom=[50,75,100,125,150,175,200];
const constrain=(scale:number)=>Math.round(1000*Math.max(.5,Math.min(2,scale)))/1000;

export function LocalPdfPreviewButton({id,name,lifetime,download}:{
  id:string;name:string;lifetime:AbortController;download:ReactNode;
}){
  const {locale}=useUiLocale();
  const trigger=useRef<HTMLButtonElement>(null),[open,setOpen]=useState(false);
  const dismiss=useCallback(()=>{
    setOpen(false);
    if(!lifetime.signal.aborted)trigger.current?.focus();
  },[lifetime]);
  const fileLifetime=open?experienceFileLifetime(lifetime,id):undefined;
  const read=useCallback(()=>experienceBlob(lifetime,id,'pdf-preview'),[id,lifetime]);
  return <>
    <button className="media-button" ref={trigger} type="button" aria-haspopup="dialog"
      aria-label={(locale==='zh'?'查看 PDF：':'View PDF: ')+name} onClick={()=>setOpen(true)}>{locale==='zh'?'查看':'View'}</button>
    {fileLifetime&&<PdfPreviewDialog key={id} name={name} lifetime={fileLifetime} read={read} dismiss={dismiss} download={download}/>}
  </>;
}

function pageLayout(size:Size,page:number,zoom:Zoom,area:Size):PageLayout{
  const fitWidth=Math.max(1,area.width-28)/size.width;
  const fitHeight=Math.max(1,area.height-28)/size.height;
  const selected=zoom==='page'?Math.min(fitWidth,fitHeight):zoom==='width'?fitWidth:zoom;
  const scale=Math.min(selected,4096/size.width,4096/size.height);
  return {page,scale,width:size.width*scale,height:size.height*scale};
}

function getViewportPages(pane:HTMLDivElement){
  const viewport=pane.getBoundingClientRect();
  const top=viewport.top,bottom=top+pane.clientHeight;
  let current:number|undefined;
  const bands=Array.from(pane.querySelectorAll<HTMLElement>('[data-viewer-page]'),element=>{
    const rect=element.getBoundingClientRect();
    const page=Number(element.dataset.viewerPage);
    // The current page is the one at the reading position, even when the next
    // page is much larger and should receive a high rasterization priority.
    if(rect.top<=top+24)current=page;
    return {page,
      visible:Math.max(0,Math.min(rect.bottom,bottom)-Math.max(rect.top,top)),
      distance:Math.max(rect.top-bottom,top-rect.bottom,0)};
  });
  const ordered=bands.sort((a,b)=>b.visible-a.visible||a.distance-b.distance||a.page-b.page);
  const page=current??ordered[0]?.page;
  if(page===undefined)return {page,paint:[]};
  const paint=[page,...ordered.filter(item=>item.visible>0&&item.page!==page).map(item=>item.page)];
  if(paint.length<nearbyRasterTarget)
    paint.push(...ordered.filter(item=>!paint.includes(item.page)).slice(0,nearbyRasterTarget-paint.length).map(item=>item.page));
  return {page,paint};
}

export function PdfPreviewDialog({name,lifetime,read,dismiss,download,shareHeading}:{
  name:string;lifetime:AbortController;read:(signal:AbortSignal)=>Blob|undefined|Promise<Blob|undefined>;
  dismiss:()=>void;download:ReactNode;shareHeading?:ReactNode;
}){
  const {locale}=useUiLocale(),text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const pane=useRef<HTMLDivElement>(null);
  const anchor=useRef<ReturnType<typeof captureScrollAnchor>>(undefined),jump=useRef(0);
  const queueRef=useRef<Promise<void>>(Promise.resolve());
  const enqueue=useCallback((job:()=>Promise<void>)=>{queueRef.current=queueRef.current.then(job);},[]);
  const [loaded,setLoaded]=useState<{reader:Reader;sizes:Size[]}>();
  const [failed,setFailed]=useState(false);
  const [page,setPage]=useState(1);
  const [paintedPages,setPaintedPages]=useState<number[]>([1]);
  const [continuous,setContinuous]=useState(true);
  const [zoom,setZoom]=useState<Zoom>('page');
  const area=useViewerArea(pane);
  const total=loaded?.sizes.length??0;
  const current=loaded? pageLayout(loaded.sizes[page-1],page,zoom,area):undefined;
  const layout=loaded?.sizes.map((size,index)=>pageLayout(size,index+1,zoom,area))??[];
  const pixelBudget=continuous?Math.min(maxPagePixels,Math.floor(maxTotalPagePixels/Math.max(1,paintedPages.length))):maxPagePixels;

  useEffect(()=>{
    // Only the browser effect needs PDF.js, its CMaps and its worker.
    if(import.meta.env.SSR)return;
    const controller=new AbortController(),signal=AbortSignal.any([lifetime.signal,controller.signal]);
    let opened:Reader|undefined;
    let timer=window.setTimeout(expired,45_000);
    function expired(){
      if(!signal.aborted){setFailed(true);controller.abort();}
    }
    async function load(){
      try{
        const blob=await read(signal);
        signal.throwIfAborted();
        if(!blob)throw Error('PDF unavailable');
        const {openLocalPdf}=await import('../../lib/assets/local-pdf-renderer');
        signal.throwIfAborted();
        window.clearTimeout(timer);
        timer=window.setTimeout(expired,12_000);
        opened=await openLocalPdf(blob,signal);
        const sizes:Size[]=[];
        for(let number=1;number<=opened.document.numPages;number++){
          signal.throwIfAborted();
          const page=await opened.document.getPage(number);
          try{
            const {width,height}=page.getViewport({scale:1});
            if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)
              throw Error('PDF dimensions');
            sizes.push({width,height});
          }finally{page.cleanup();}
        }
        if(!signal.aborted)setLoaded({reader:opened,sizes});
      }catch{
        opened?.close();
        if(!signal.aborted)setFailed(true);
      }finally{window.clearTimeout(timer);}
    }
    void load();
    return ()=>{window.clearTimeout(timer);controller.abort();opened?.close();};
  },[lifetime,read]);

  const readVisible=useCallback(()=>{
    const element=pane.current;
    if(!element||!continuous)return;
    const {page,paint}=getViewportPages(element);
    if(page===undefined)return;
    setPage(page);
    setPaintedPages(current=>current.length===paint.length&&current.every((item,index)=>item===paint[index])?current:paint);
  },[continuous]);

  useLayoutEffect(()=>{
    const element=pane.current;
    if(!element||!total)return;
    if(jump.current){
      const number=jump.current;
      jump.current=0;
      alignPage(element,number);
    }else if(anchor.current){
      restoreScrollAnchor(element,anchor.current);
      anchor.current=undefined;
    }
    readVisible();
  },[zoom,area.width,area.height,total,continuous,readVisible]);

  useEffect(()=>{
    const element=pane.current;
    if(!element||!continuous)return;
    let frame=0;
    function scroll(){
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;readVisible();});
    }
    element.addEventListener('scroll',scroll,{passive:true});
    return ()=>{element.removeEventListener('scroll',scroll);if(frame)cancelAnimationFrame(frame);};
  },[continuous,readVisible]);

  function navigate(next:number){
    const element=pane.current;
    if(!element||next<1||next>total)return;
    setPage(next);
    if(continuous){alignPage(element,next);readVisible();}
    else {element.scrollLeft=0;element.scrollTop=0;}
  }
  function toggleMode(){
    jump.current=page;
    setPaintedPages([page]);
    setContinuous(!continuous);
  }
  function changeZoom(next:Zoom,point?:{x:number;y:number}){
    if(!loaded||failed||next===zoom)return;
    if(pane.current)anchor.current=captureScrollAnchor(pane.current,point);
    setZoom(next);
  }
  useViewerGestures(pane,(factor,point)=>current&&changeZoom(constrain(current.scale*factor),point),()=>changeZoom('page'));
  const fail=useCallback(()=>{loaded?.reader.close();setFailed(true);},[loaded]);
  const disabled=!loaded||failed;
  const displayZoom=current&&current.scale>0?Math.round(current.scale*100):null;
  const selectedPercent=typeof zoom==='number'?Math.round(zoom*100):zoom;
  const toolbar=<div className="local-media-tools local-pdf-toolbar" aria-label={text('PDF 阅读操作','PDF reading controls')}>
    <button className="media-button" type="button" disabled={disabled||page<=1} onClick={()=>navigate(page-1)}>{text('上一页','Previous')}</button>
    <span className="local-pdf-page" aria-live="polite">{page} / {total||'—'}</span>
    <button className="media-button" type="button" disabled={disabled||page>=total} onClick={()=>navigate(page+1)}>{text('下一页','Next')}</button>
    <button className="media-button" type="button" disabled={disabled} aria-label={text('连续阅读','Continuous reading')} aria-pressed={continuous} onClick={toggleMode}>
      {continuous?text('连续阅读','Continuous'):text('单页阅读','Single page')}
    </button>
    <div className="local-media-zoom">
      <button className="media-button" type="button" disabled={disabled||(!current||current.scale<=.5)}
        aria-label={text('缩小','Zoom out')} onClick={()=>current&&changeZoom(constrain(current.scale/1.25))}>−</button>
      <output aria-label={text('PDF 缩放比例','PDF zoom percentage')}>{displayZoom===null?'—':displayZoom+'%'}</output>
      <button className="media-button" type="button" disabled={disabled||(!current||current.scale>=2)}
        aria-label={text('放大','Zoom in')} onClick={()=>current&&changeZoom(constrain(current.scale*1.25))}>+</button>
    </div>
    <button className="media-button" type="button" disabled={disabled} aria-pressed={zoom==='width'} onClick={()=>changeZoom('width')}>{text('适应宽度','Fit width')}</button>
    <button className="media-button" type="button" disabled={disabled} aria-pressed={zoom==='page'} onClick={()=>changeZoom('page')}>{text('适应页面','Fit page')}</button>
    <select className="media-select" aria-label={text('PDF 缩放','PDF zoom')} disabled={disabled}
      value={selectedPercent} onChange={event=>{
        const value=event.target.value;
        changeZoom(value==='page'||value==='width'?value:Number(value)/100);
      }}>
      <option value="page">{text('适应页面','Fit page')}</option>
      <option value="width">{text('适应宽度','Fit width')}</option>
      {typeof selectedPercent==='number'&&!fixedZoom.includes(selectedPercent)&&<option value={selectedPercent}>{selectedPercent}%</option>}
      {fixedZoom.map(percent=><option key={percent} value={percent}>{percent}%</option>)}
    </select>
    {!shareHeading&&download}
  </div>;
  return <ViewerDialog className={'local-pdf-dialog'+(shareHeading?' pdf-share-viewer':'')} name={name} lifetime={lifetime} dismiss={dismiss}
    tools={toolbar} headingDetails={shareHeading} headingActions={shareHeading&&download}>
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The reading area accepts keyboard scroll and zoom. */}
    <div className="local-media-pane local-pdf-pane" ref={pane} role="region" tabIndex={0} aria-label={text('PDF 阅读区','PDF reading area')}>
      {failed?<p role="alert">{text('此 PDF 无法预览。你仍可下载原文件。','This PDF could not be previewed. You can still download the original.')}</p>:
        !loaded?<p role="status">{text('正在读取页面…','Loading page…')}</p>:
          <div className="local-pdf-pages" style={continuous?{paddingBottom:Math.max(14,area.height-layout.at(-1)!.height-14)}:undefined}>
            {(continuous?layout:current?[current]:[]).map(frame=>{
              const label=text('PDF 第 '+frame.page+' 页','PDF page '+frame.page);
              return <section key={frame.page} className="local-pdf-sheet" data-viewer-page={frame.page} aria-label={label}
                style={{width:frame.width,height:frame.height}}>
                {(continuous?paintedPages.includes(frame.page):true)&&
                  <PdfCanvas reader={loaded.reader} frame={frame} label={label} pixelBudget={pixelBudget} enqueue={enqueue} fail={fail}/>}
              </section>;
            })}
          </div>}
    </div>
  </ViewerDialog>;
}

function alignPage(pane:HTMLDivElement,page:number){
  const target=pane.querySelector('[data-viewer-page="'+page+'"]');
  if(target)pane.scrollTop+=target.getBoundingClientRect().top-pane.getBoundingClientRect().top-14;
}

function PdfCanvas({reader,frame,label,pixelBudget,enqueue,fail}:{
  reader:Reader;frame:PageLayout;label:string;pixelBudget:number;enqueue:(job:()=>Promise<void>)=>void;fail:()=>void;
}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [painted,setPainted]=useState<string>();
  const {page,width,height,scale}=frame;
  const key=page+':'+width+':'+height+':'+pixelBudget;
  useEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    const controller=new AbortController();
    let cancel=()=>{};
    enqueue(async()=>{
      if(controller.signal.aborted)return;
      const timer=window.setTimeout(()=>{
        controller.abort();
        cancel();
        fail();
      },12_000);
      try{
        const source=await reader.document.getPage(page);
        try{
          if(controller.signal.aborted)return;
          const viewport=source.getViewport({scale});
          const ratio=Math.min(window.devicePixelRatio||1,2,4096/width,4096/height,Math.sqrt(pixelBudget/(width*height)));
          element.width=Math.max(1,Math.floor(width*ratio));
          element.height=Math.max(1,Math.floor(height*ratio));
          const task=source.render({canvas:element,viewport,transform:[ratio,0,0,ratio,0,0],annotationMode:reader.annotationMode});
          cancel=()=>task.cancel();
          await task.promise;
          if(!controller.signal.aborted)setPainted(key);
        }finally{source.cleanup();}
      }catch{
        if(!controller.signal.aborted)fail();
      }finally{window.clearTimeout(timer);}
    });
    return ()=>{
      controller.abort();
      cancel();
      element.width=element.height=0;
    };
  },[height,key,page,width,scale,pixelBudget,reader,enqueue,fail]);
  return <canvas ref={canvas} width={0} height={0} aria-label={label} hidden={painted!==key}/>;
}
