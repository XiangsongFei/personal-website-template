'use client';

import {useCallback,useEffect,useId,useRef,useState,type MouseEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useMediaMenuFocus} from './media-menu';
import {useUiLocale} from './ui-locale';

export function useFileDialog(){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const focusMenu=useMediaMenuFocus();
  const close=useCallback(()=>{
    setOpen(false);
    requestAnimationFrame(()=>{
      if(focusMenu)focusMenu();
      else if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});
      else document.querySelector<HTMLElement>('.media-directory h2')?.focus({preventScroll:true});
    });
  },[focusMenu]);
  const show=useCallback((event:MouseEvent<HTMLButtonElement>)=>{
    trigger.current=event.currentTarget;
    setOpen(true);
  },[]);
  return {open,show,close};
}

export function FileDialog({title,close,children,className='',headingAction}:{
  title:string;close:()=>void;children:ReactNode;className?:string;headingAction?:ReactNode;
}){
  const id=useId(),dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    element?.querySelector<HTMLElement>('[data-dialog-focus]')?.focus();
    return ()=>element?.close();
  },[]);
  return createPortal(<dialog ref={dialog} className={'media-file-dialog '+className}
    aria-labelledby={id} onCancel={event=>{event.preventDefault();close();}}>
    {headingAction?<header><h3 id={id}>{title}</h3>{headingAction}</header>:<h3 id={id}>{title}</h3>}
    {children}
  </dialog>,document.body);
}

export function FileConfirmation({label,accessibleLabel,title,description,children,confirmLabel,onConfirm}:{
  label:string;accessibleLabel?:string;title:string;description:string;children?:ReactNode;confirmLabel:string;onConfirm:()=>void;
}){
  const {locale}=useUiLocale(),dialog=useFileDialog();
  return <>
    <button className="media-button media-button-subtle media-delete-trigger"
      type="button" aria-label={accessibleLabel} aria-haspopup="dialog" onClick={dialog.show}>{label}</button>
    {dialog.open&&<FileDialog title={title} close={dialog.close} className="media-delete-dialog">
      <p>{description}</p>
      {children}
      <div className="record-confirm-actions">
        <button className="media-button" type="button" data-dialog-focus onClick={dialog.close}>{locale==='zh'?'取消':'Cancel'}</button>
        <button className="media-button media-delete-confirm" type="button" onClick={()=>{dialog.close();onConfirm();}}>{confirmLabel}</button>
      </div>
    </FileDialog>}
  </>;
}
