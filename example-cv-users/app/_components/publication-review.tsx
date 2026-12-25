'use client';

import {useId,useLayoutEffect,useRef,type ReactNode} from 'react';
import {useUiLocale} from './ui-locale';

export function PublicationReview({title,action,children,confirmed,onConfirmChange,onCancel,onSubmit,disabled,readOnly=false,consentLabel}:{
  title:string;action:string;children:ReactNode;confirmed:boolean;onConfirmChange:(value:boolean)=>void;
  onCancel:()=>void;onSubmit:()=>void;disabled?:boolean;readOnly?:boolean;consentLabel?:string;
}){
  const {locale}=useUiLocale();
  const id=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{
    const element=dialog.current;
    const opener=document.activeElement;
    element?.showModal();
    heading.current?.focus();
    return ()=>{
      element?.close();
      if(opener instanceof HTMLElement&&opener.isConnected&&!opener.matches(':disabled'))
        opener.focus({preventScroll:true});
    };
  },[]);
  return <dialog ref={dialog} className="publication-review" aria-labelledby={id}
    onCancel={event=>{event.preventDefault();onCancel();}}>
    <header><h2 id={id} tabIndex={-1} ref={heading}>{title}</h2></header>
    <div className="publication-review-body">{children}</div>
    <footer>
      {!readOnly&&<label className="publication-confirm">
        <input type="checkbox" disabled={disabled} checked={confirmed} onChange={event=>onConfirmChange(event.target.checked)}/>
        {consentLabel??(locale==='zh'?'我已检查并确认本次操作':'I have reviewed and confirm this operation')}
      </label>}
      <div className="publication-actions">
        <button type="button" className="dashboard-action dashboard-action-secondary" onClick={onCancel}>
          {readOnly?(locale==='zh'?'关闭':'Close'):(locale==='zh'?'取消':'Cancel')}
        </button>
        {!readOnly&&<button type="button" className="dashboard-action dashboard-action-primary" disabled={disabled||!confirmed} onClick={onSubmit}>{action}</button>}
      </div>
    </footer>
  </dialog>;
}
