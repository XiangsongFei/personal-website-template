'use client';

import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {experienceBlob,experienceFileLifetime,experienceUrl,releaseExperienceUrl,type ExperienceAsset} from '../../lib/assets/local-experience';
import type {createImagePreview} from '../../lib/assets/local-file-validation';
import {captureScrollAnchor,restoreScrollAnchor,useViewerArea,useViewerGestures,ViewerDialog} from './media-viewer';
import {useUiLocale} from './ui-locale';
import {useMediaMenuFocus} from './media-menu';

type Decoded=Exclude<Awaited<ReturnType<typeof createImagePreview>>,string|undefined>;
const constrain=(scale:number)=>Math.max(.25,Math.min(2,scale));

export function LocalImagePreviewButton({asset,lifetime,download,label}:{
  asset:ExperienceAsset;lifetime:AbortController;download:ReactNode;label:string;
}){
  const {locale}=useUiLocale(),focusMenu=useMediaMenuFocus();
  const button=useRef<HTMLButtonElement>(null),[open,setOpen]=useState(false);
  const dismiss=useCallback(()=>{
    setOpen(false);
    if(!lifetime.signal.aborted){
      if(focusMenu)focusMenu();
      else button.current?.focus();
    }
  },[lifetime,focusMenu]);
  const fileLifetime=open?experienceFileLifetime(lifetime,asset.id):undefined;
  const read=useCallback(()=>experienceBlob(lifetime,asset.id,'image-preview'),[asset.id,lifetime]);
  const acquire=useCallback((blob:Blob)=>experienceUrl(lifetime,asset.id,blob),[asset.id,lifetime]);
  return <>
    <button ref={button} className="media-button" type="button" aria-haspopup="dialog"
      aria-label={(locale==='zh'?'查看图片 ':'View image ')+asset.name} onClick={()=>setOpen(true)}>{label}</button>
    {fileLifetime&&<ImagePreviewDialog key={asset.id} name={asset.name} mime={asset.mime} lifetime={fileLifetime} read={read}
      acquire={acquire} release={releaseExperienceUrl} dismiss={dismiss} download={download}/>}
  </>;
}

export function ImagePreviewDialog({name,mime,lifetime,read,acquire,release,dismiss,download}:{
  name:string;mime:ExperienceAsset['mime'];lifetime:AbortController;
  read:(signal:AbortSignal)=>Blob|undefined|Promise<Blob|undefined>;
  acquire:(blob:Blob)=>string|undefined;release:(url:string)=>void;dismiss:()=>void;download:ReactNode;
}){
  const {locale}=useUiLocale(),text=(zh:string,en:string)=>locale==='zh'?zh:en;
  const pane=useRef<HTMLDivElement>(null),anchor=useRef<ReturnType<typeof captureScrollAnchor>>(undefined);
  const drag=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null);
  const [ready,setReady]=useState<(Decoded&{url:string})>();
  const [failure,setFailure]=useState(false);
  const [zoom,setZoom]=useState<'fit'|number>('fit');
  const area=useViewerArea(pane);
  const fit=ready?Math.min(1,Math.max(1,area.width-28)/ready.width,Math.max(1,area.height-28)/ready.height):1;
  const scale=zoom==='fit'?fit:zoom;
  const width=ready?Math.max(1,Math.round(ready.width*scale)):0;
  const height=ready?Math.max(1,Math.round(ready.height*scale)):0;
  const pannable=width+28>area.width||height+28>area.height;

  useEffect(()=>{
    if(mime==='application/pdf')return;
    const stop=new AbortController(), signal=AbortSignal.any([lifetime.signal,stop.signal]);
    let url:string|undefined;
    void (async()=>{
      try{
        const input=await read(signal);
        signal.throwIfAborted();
        if(!input)throw Error('Image unavailable');
        const {createImagePreview}=await import('../../lib/assets/local-file-validation');
        const decoded=await createImagePreview(input,mime,3072,signal);
        if(signal.aborted)return;
        if(!decoded||typeof decoded==='string')throw Error('Image unavailable');
        url=acquire(decoded.blob);
        if(!url)throw Error('Image unavailable');
        setReady({...decoded,url});
      }catch{if(!signal.aborted)setFailure(true);}
    })();
    return ()=>{stop.abort();if(url)release(url);};
  },[acquire,lifetime,mime,read,release]);

  function change(next:'fit'|number,point?:{x:number;y:number}){
    if(!ready||next===zoom)return;
    if(pane.current)anchor.current=captureScrollAnchor(pane.current,point);
    setZoom(next);
  }
  useLayoutEffect(()=>{
    if(pane.current&&anchor.current)restoreScrollAnchor(pane.current,anchor.current);
    anchor.current=undefined;
  },[width,height,zoom]);
  useViewerGestures(pane,(factor,point)=>change(constrain(scale*factor),point),()=>change('fit'));

  const buttons=<div className="local-media-tools" aria-label={text('图片查看操作','Image viewing controls')}>
    <div className="local-media-zoom">
      <button className="media-button" type="button" disabled={!ready||scale<=.25}
        aria-label={text('缩小','Zoom out')} onClick={()=>change(constrain(scale/1.25))}>−</button>
      <output aria-label={text('图片缩放比例','Image zoom')}>{Math.round(scale*100)}%</output>
      <button className="media-button" type="button" disabled={!ready||scale>=2}
        aria-label={text('放大','Zoom in')} onClick={()=>change(constrain(scale*1.25))}>+</button>
    </div>
    <button className="media-button" type="button" disabled={!ready} aria-pressed={zoom==='fit'} onClick={()=>change('fit')}>{text('适应窗口','Fit window')}</button>
    <button className="media-button" type="button" disabled={!ready} aria-pressed={zoom===1} onClick={()=>change(1)}>100%</button>
    {download}
    {ready&&(ready.width!==ready.originalWidth||ready.height!==ready.originalHeight)&&
      <span className="local-media-dimensions">{text('预览','Preview')} {ready.width} × {ready.height} · {text('原图','Original')} {ready.originalWidth} × {ready.originalHeight}</span>}
  </div>;
  return <ViewerDialog className="local-image-dialog" name={name} lifetime={lifetime} dismiss={dismiss} tools={buttons}>
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The scroll area accepts keyboard pan and zoom. */}
    <div ref={pane} className="local-media-pane local-image-pane" role="region" tabIndex={0} aria-label={text('图片画布','Image canvas')}
      data-pannable={pannable?'':undefined}
      onPointerDown={event=>{
        if(!pannable||event.pointerType!=='mouse'||event.button!==0)return;
        const target=event.currentTarget;
        target.setPointerCapture(event.pointerId);
        target.dataset.dragging='';
        drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,left:target.scrollLeft,top:target.scrollTop};
      }}
      onPointerMove={event=>{
        const start=drag.current;
        if(!start||start.id!==event.pointerId)return;
        event.currentTarget.scrollLeft=start.left+start.x-event.clientX;
        event.currentTarget.scrollTop=start.top+start.y-event.clientY;
      }}
      onLostPointerCapture={event=>{drag.current=null;delete event.currentTarget.dataset.dragging;}}>
      {failure?<p role="alert">{download?text('无法查看这张图片。你仍可下载原文件。','This image cannot be viewed. You can still download the original.'):
        text('无法查看这张图片。','This image cannot be viewed.')}</p>:
        !ready?<p role="status">{text('正在读取图片…','Loading image…')}</p>:
          <div className="local-image-stage">
            {/* eslint-disable-next-line @next/next/no-img-element -- Private Blob URLs are rendered locally. */}
            <img data-viewer-page="image" src={ready.url} alt={name} width={width} height={height} draggable={false}
              onError={()=>setFailure(true)}/>
          </div>}
    </div>
  </ViewerDialog>;
}
