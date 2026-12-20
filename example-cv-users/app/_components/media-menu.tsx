'use client';

import {createContext,useCallback,useContext,useEffect,useId,useRef,type ReactNode} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';

const MenuFocus=createContext<(()=>void)|undefined>(undefined);
export const useMediaMenuFocus=()=>useContext(MenuFocus);

export function MediaMenu({label,accessibleLabel,children,compact=false,keepControlsOpen=false,triggerAttributes,icon,disabled=false}:{
  label:string;accessibleLabel?:string;compact?:boolean;keepControlsOpen?:boolean;
  triggerAttributes?:{id?:string;'data-edit-field'?:string;'data-edit-item'?:string;'data-edit-locale'?:string};
  children:ReactNode;
  icon?:ReactNode;
  disabled?:boolean;
}){
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const target=trigger.current,popover=panel.current;
    if(!target||!popover)return;
    function place(){
      if(!popover!.matches(':popover-open'))return;
      popover!.style.maxHeight='';
      const button=target!.getBoundingClientRect(),menu=popover!.getBoundingClientRect();
      const viewportBottom=window.innerHeight-8;
      const anchorTop=Math.min(viewportBottom,Math.max(8,button.top));
      const anchorBottom=Math.min(viewportBottom,Math.max(8,button.bottom));
      const below=viewportBottom-anchorBottom-6,above=anchorTop-14;
      const upwards=below<menu.height&&above>below;
      const height=Math.max(1,upwards?above:below);
      const preferredLeft=target!.closest('.history-dialog .history-filter-menu')?button.left:button.right-menu.width;
      const left=Math.max(8,Math.min(preferredLeft,window.innerWidth-menu.width-8));
      if(keepControlsOpen||menu.height>height)popover!.style.maxHeight=height+'px';
      const actualHeight=Math.min(menu.height,height);
      const top=upwards?anchorTop-6-actualHeight:anchorBottom+6;
      popover!.style.left=left+'px';
      popover!.style.top=Math.max(8,top)+'px';
      popover!.dataset.positioned='';
    }
    function detach(){
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
    }
    function keyboard(event:KeyboardEvent) {
      if(event.key!=='Escape'||!popover!.matches(':popover-open'))return;
      const focused=document.activeElement;
      if(focused!==target&&!popover!.contains(focused))return;
      event.preventDefault();
      event.stopPropagation();
      popover!.hidePopover();
      target!.focus({preventScroll:true});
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
    if(keepControlsOpen)window.addEventListener('keydown',keyboard,true);
    const unwatch=keepControlsOpen ? watchAccountSession(()=>{
      if(popover.matches(':popover-open'))popover.hidePopover();
    },true) : undefined;
    return ()=>{
      popover.removeEventListener('toggle',toggle);
      window.removeEventListener('keydown',keyboard,true);
      detach();
      unwatch?.();
    };
  },[keepControlsOpen]);
  const focus=useCallback(()=>trigger.current?.focus(),[]);
  function close(){
    if(panel.current?.matches(':popover-open')){panel.current.hidePopover();focus();}
  }
  return <div className="media-action-menu">
    <button className={'media-button media-menu-trigger'+(compact?' media-menu-link':'')} ref={trigger}
      type="button" disabled={disabled} aria-label={accessibleLabel} popoverTarget={id} {...triggerAttributes}>{icon}{label}</button>
    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Dismiss after the native controls handle activation. */}
    <div id={id} ref={panel} className="media-action-panel" popover="auto" role="group" aria-label={accessibleLabel??label}
      onClick={event=>{if(!keepControlsOpen&&event.target instanceof Element&&event.currentTarget.contains(event.target)&&event.target.closest('button,a'))close();}}
      onChange={event=>{if(!keepControlsOpen&&event.target instanceof HTMLSelectElement&&event.currentTarget.contains(event.target))close();}}>
      <MenuFocus.Provider value={focus}>{children}</MenuFocus.Provider>
    </div>
  </div>;
}
