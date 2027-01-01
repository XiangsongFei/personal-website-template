'use client';
import {useLayoutEffect,useRef} from 'react';

// The editor frame stays sandboxed (no scripts, no same-origin access). Measure
// only static layout in an inert, inaccessible shadow tree. The scrolling box
// belongs to the editor so a fresh srcDoc does not reset the user's reading position.
const layoutTags=new Set('HEADER NAV STRONG MAIN DIV H1 H2 H3 H4 P SPAN A SECTION ARTICLE DL DT DD IMG FOOTER'.split(' '));
function measure(html:string,host:HTMLElement){
  const doc=new DOMParser().parseFromString(html,'text/html');
  const root=host.shadowRoot??host.attachShadow({mode:'open'});
  const css=document.createElement('style');
  css.textContent=(doc.querySelector('style')?.textContent??'')
    .replaceAll('@media(','@container (').replaceAll('vw','cqw');
  const body=doc.body;
  body.lang=doc.documentElement.lang;
  for(const node of body.querySelectorAll('*')){
    if(!layoutTags.has(node.tagName)){node.remove();continue;}
    for(const name of node.getAttributeNames()){
      if(['id','class','alt'].includes(name))continue;
      if(node.tagName==='IMG'&&name==='src'&&node.getAttribute(name)?.startsWith('data:image/png;base64,'))continue;
      node.removeAttribute(name);
    }
  }
  root.replaceChildren(css,body);
  return body;
}

export function SectionPreview({html,title,target,settled}:{html:string;title:string;target:string;settled:boolean}){
  const frame=useRef<HTMLIFrameElement>(null),host=useRef<HTMLDivElement>(null);
  const previous=useRef<string|null>(null);
  useLayoutEffect(()=>{
    const mirror=host.current,child=frame.current;
    const box=child?.parentElement;
    if(!mirror||!child||!box)return;
    const body=measure(html,mirror);
    const pictures=[...body.querySelectorAll('img')];
    function size(){
      if(!box||!child||!box.clientWidth||!box.clientHeight)return;
      child.style.height=Math.max(box.clientHeight,Math.ceil(body.getBoundingClientRect().height))+'px';
      if(previous.current===target)return;
      const anchor=body.querySelector('#'+CSS.escape(target));
      if(target!=='top'&&!anchor)return;
      const y=anchor?anchor.getBoundingClientRect().top-body.getBoundingClientRect().top:0;
      box.scrollTop=Math.max(0,y-8);
      // The editor resolves private assets after the first HTML render.
      // A provisional position is not final until all images have geometry.
      if(settled&&pictures.every(img=>img.complete))previous.current=target;
    }
    const observer=new ResizeObserver(size);
    observer.observe(box);observer.observe(body);
    for(const img of pictures){
      img.addEventListener('load',size);img.addEventListener('error',size);
    }
    size();
    return ()=>{
      observer.disconnect();
      for(const img of pictures){
        img.removeEventListener('load',size);img.removeEventListener('error',size);
      }
    };
  },[html,target,settled]);
  return <div className="ecv-preview-scroll" data-anchor={target}>
    <div inert aria-hidden="true" className="ecv-layout-probe" ref={host}/>
    <iframe ref={frame} sandbox="" referrerPolicy="no-referrer" title={title} srcDoc={html}/>
  </div>;
}
