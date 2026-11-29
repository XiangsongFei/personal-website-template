'use client';

import {createContext,useCallback,useContext,useEffect,useId,useRef,type ReactNode} from 'react';

const MenuFocus=createContext<(()=>void)|undefined>(undefined);
export const useMediaMenuFocus=()=>useContext(MenuFocus);

export function MediaMenu({label,children,compact=false}:{
  label:string;compact?:boolean;
  children:ReactNode;
}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const target=trigger.current,popover=panel.current;
    if(!target||!popover)return;
    function place(){
      if(!popover!.matches(':popover-open'))return;
      const button=target!.getBoundingClientRect(),menu=popover!.getBoundingClientRect();
      const below=window.innerHeight-button.bottom-16,above=button.top-16;
      const upwards=below<menu.height&&above>below;
      const height=Math.max(80,upwards?above:below);
      const left=Math.max(8,Math.min(button.right-menu.width,window.innerWidth-menu.width-8));
      popover!.style.maxHeight=height+'px';
      const actualHeight=Math.min(menu.height,height);
      const top=upwards?button.top-6-actualHeight:button.bottom+6;
      popover!.style.left=left+'px';
      popover!.style.top=Math.max(8,top)+'px';
      popover!.dataset.positioned='';
    }
    function detach(){
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
    }
    function toggle(){
      if(popover!.matches(':popover-open')){
        place();
        window.addEventListener('resize',place);
        window.addEventListener('scroll',place,true);
      }
      else {
        detach();
        delete popover!.dataset.positioned;
        popover!.style.maxHeight='';
      }
    }
    popover.addEventListener('toggle',toggle);
    return ()=>{popover.removeEventListener('toggle',toggle);detach();};
  },[]);
  const focus=useCallback(()=>trigger.current?.focus(),[]);
  function close(){
    if(panel.current?.matches(':popover-open'))panel.current.hidePopover();
    focus();
  }
  return <div className="media-action-menu">
    <button className={compact?'media-menu-trigger media-menu-link':'media-button media-menu-trigger'} ref={trigger}
      type="button" popoverTarget={id}>{label}</button>
    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Dismiss after the native controls handle activation. */}
    <div id={id} ref={panel} className="media-action-panel" popover="auto" role="group" aria-label={label}
      onClick={event=>{if(event.target instanceof Element&&event.currentTarget.contains(event.target)&&event.target.closest('button,a'))close();}}
      onChange={event=>{if(event.target instanceof HTMLSelectElement&&event.currentTarget.contains(event.target))close();}}>
      <MenuFocus.Provider value={focus}>{children}</MenuFocus.Provider>
    </div>
  </div>;
}
