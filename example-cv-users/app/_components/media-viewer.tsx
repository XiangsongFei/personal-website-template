'use client';

import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {useUiLocale} from './ui-locale';
import './media-viewer.css';

type Point={x:number;y:number};
type ZoomStep=(factor:number,point?:Point)=>void;
type ScrollAnchor={id:string;x:number;y:number;offsetX:number;offsetY:number};

export function captureScrollAnchor(pane:HTMLElement,point?:Point):ScrollAnchor|undefined{
  const box=pane.getBoundingClientRect();
  const offsetX=point?Math.max(0,Math.min(pane.clientWidth,point.x-box.left)):pane.clientWidth/2;
  const offsetY=point?Math.max(0,Math.min(pane.clientHeight,point.y-box.top)):pane.clientHeight/2;
  let nearest:{id:string;rect:DOMRect;distance:number}|undefined;
  for(const element of pane.querySelectorAll<HTMLElement>('[data-viewer-page]')){
    const rect=element.getBoundingClientRect(),y=box.top+offsetY;
    if(!rect.width||!rect.height)continue;
    const distance=Math.max(rect.top-y,y-rect.bottom,0);
    if(!nearest||distance<nearest.distance)nearest={id:element.dataset.viewerPage!,rect,distance};
  }
  if(!nearest)return;
  const {id,rect}=nearest;
  const fraction=(px:number,size:number)=>Math.max(0,Math.min(1,px/size));
  return {id,x:fraction(box.left+offsetX-rect.left,rect.width),y:fraction(box.top+offsetY-rect.top,rect.height),offsetX,offsetY};
}

export function restoreScrollAnchor(pane:HTMLElement,anchor:ScrollAnchor){
  const page=Array.from(pane.querySelectorAll<HTMLElement>('[data-viewer-page]')).find(element=>element.dataset.viewerPage===anchor.id);
  if(!page)return;
  const rect=page.getBoundingClientRect(),box=pane.getBoundingClientRect();
  pane.scrollLeft+=rect.left-box.left+rect.width*anchor.x-anchor.offsetX;
  pane.scrollTop+=rect.top-box.top+rect.height*anchor.y-anchor.offsetY;
}

export function useViewerArea(pane:RefObject<HTMLDivElement|null>){
  const [area,setArea]=useState({width:0,height:0});
  useLayoutEffect(()=>{
    const element=pane.current;
    if(!element)return;
    const resize=()=>{
      const {clientWidth:width,clientHeight:height}=element;
      setArea(current=>current.width===width&&current.height===height?current:{width,height});
    };
    resize();
    const observer=new ResizeObserver(resize);
    observer.observe(element);
    return ()=>observer.disconnect();
  },[pane]);
  return area;
}

export function useViewerGestures(pane:RefObject<HTMLDivElement|null>,onZoom:ZoomStep,onReset:()=>void){
  const controls=useRef({onZoom,onReset});
  useLayoutEffect(()=>{controls.current={onZoom,onReset};},[onZoom,onReset]);
  useEffect(()=>{
    const element=pane.current;
    if(!element)return;
    let frame=0,multiplier=1,lastPoint:Point|undefined,safariScale=0;
    function enqueue(factor:number,point?:Point){
      if(!Number.isFinite(factor)||factor<=0)return;
      multiplier=Math.max(.5,Math.min(2,multiplier*factor));
      lastPoint=point;
      if(frame)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        controls.current.onZoom(multiplier,lastPoint);
        multiplier=1;
      });
    }
    function wheel(event:WheelEvent){
      if(!event.ctrlKey&&!event.metaKey||!event.cancelable)return;
      event.preventDefault();
      if(safariScale)return;
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?element!.clientHeight:1);
      enqueue(Math.exp(-Math.max(-160,Math.min(160,delta))*.004),{x:event.clientX,y:event.clientY});
    }
    function gesture(event:Event){
      if(!event.cancelable)return;
      const pinch=event as Event&{scale:number;clientX?:number;clientY?:number};
      if(!Number.isFinite(pinch.scale)||pinch.scale<=0)return;
      event.preventDefault();
      if(event.type==='gestureend'){safariScale=0;return;}
      if(event.type==='gesturechange'&&safariScale)enqueue(pinch.scale/safariScale,
        pinch.clientX!==undefined&&pinch.clientY!==undefined?{x:pinch.clientX,y:pinch.clientY}:undefined);
      safariScale=pinch.scale;
    }
    function key(event:KeyboardEvent){
      if(event.target!==element||event.ctrlKey||event.metaKey||event.altKey)return;
      if(event.key==='0'){event.preventDefault();controls.current.onReset();}
      else if(['=','+','-'].includes(event.key)){
        event.preventDefault();enqueue(event.key==='-'?1/1.25:1.25);
      }
    }
    element.addEventListener('wheel',wheel,{passive:false});
    element.addEventListener('keydown',key);
    const pinchEvents=['gesturestart','gesturechange','gestureend'];
    if('GestureEvent' in window)for(const event of pinchEvents)element.addEventListener(event,gesture,{passive:false});
    return ()=>{
      if(frame)cancelAnimationFrame(frame);
      element.removeEventListener('wheel',wheel);
      element.removeEventListener('keydown',key);
      for(const event of pinchEvents)element.removeEventListener(event,gesture);
    };
  },[pane]);
}

export function ViewerDialog({className,name,lifetime,dismiss,tools,children,headingDetails,headingActions}:{
  className:string;name:string;lifetime:AbortController;dismiss:()=>void;tools:ReactNode;children:ReactNode;headingDetails?:ReactNode;headingActions?:ReactNode;
}){
  const {locale}=useUiLocale();
  const heading=useId(), dialog=useRef<HTMLDialogElement>(null), close=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    if(!element||lifetime.signal.aborted){dismiss();return;}
    const abort=()=>{element.close();dismiss();};
    element.showModal();
    close.current?.focus();
    lifetime.signal.addEventListener('abort',abort,{once:true});
    return ()=>{
      element.close();
      lifetime.signal.removeEventListener('abort',abort);
    };
  },[dismiss,lifetime]);
  function finish(){dialog.current?.close();dismiss();}
  return createPortal(<dialog ref={dialog} className={'local-media-viewer '+className} aria-labelledby={heading}
    onCancel={event=>{event.preventDefault();finish();}}>
    <header className="local-media-heading">
      {headingDetails?<div className="pdf-share-viewer-title">{headingDetails}<h2 id={heading} title={name}>{name}</h2></div>:
        <h2 id={heading} title={name}>{name}</h2>}
      {headingActions}
      <button ref={close} className="media-button" type="button" onClick={finish}>{locale==='zh'?'关闭':'Close'}</button>
    </header>
    {tools}
    {children}
  </dialog>,document.body);
}
