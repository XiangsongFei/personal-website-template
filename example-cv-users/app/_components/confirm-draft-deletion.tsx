'use client';

import {createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {FileDialog} from './local-file-dialog';
import {useUiLocale} from './ui-locale';

type DeletionRequest = {
  trigger: HTMLButtonElement;
  title: string;
  method: boolean;
  confirm: () => void;
};

const DeletionContext = createContext<{
  request: (entry: DeletionRequest) => void;
  detach: (trigger: HTMLButtonElement) => void;
} | null>(null);

export function DraftDeletionScope({children, actions}: {children: ReactNode; actions: ReactNode}) {
  const [pending, setPending] = useState<DeletionRequest | null>(null);
  const detach = useCallback((trigger: HTMLButtonElement) => {
    setPending(current => current?.trigger === trigger ? null : current);
  }, []);

  function cancel(entry: DeletionRequest) {
    setPending(null);
    requestAnimationFrame(()=>{
      if (entry.trigger.isConnected) entry.trigger.focus({preventScroll: true});
    });
  }

  return <DeletionContext.Provider value={{request: setPending, detach}}>
    {children}
    <div className="editor-actions">{actions}</div>
    {pending && <DeletionDialog entry={pending} cancel={() => cancel(pending)} confirm={() => {
      setPending(null);
      if (pending.trigger.isConnected && pending.trigger.getClientRects().length) pending.confirm();
    }}/>}
  </DeletionContext.Provider>;
}

function DeletionDialog({entry, cancel, confirm}: {entry: DeletionRequest; cancel: () => void; confirm: () => void}) {
  const {locale} = useUiLocale();
  const text = (zh: string, en: string) => locale === 'zh' ? zh : en;
  const keep=useRef<HTMLButtonElement>(null);
  const remove=useRef<HTMLButtonElement>(null);
  function cycleActions(event:KeyboardEvent<HTMLButtonElement>) {
    if(event.key!=='Tab')return;
    event.preventDefault();
    (event.currentTarget===keep.current?remove.current:keep.current)?.focus();
  }
  function dismiss(action:()=>void) {
    // Close the native dialog before the draft update moves focus to a row.
    keep.current?.closest('dialog')?.close();
    action();
  }

  return <FileDialog title={text('确认删除', 'Confirm deletion')} close={()=>dismiss(cancel)} className="record-confirm editor-record-delete-dialog">
    <p className="editor-delete-title">{entry.title}</p>
    <p>{entry.method
      ? text('将移除当前语言的方法。显式保存后，删除才会持久化。', 'This removes the method in the current language. Save explicitly to persist the deletion.')
      : text('将移除该记录的中文和英文草稿。显式保存后，删除才会持久化。', 'This removes both language versions from the draft. Save explicitly to persist the deletion.')}</p>
    <div className="record-confirm-actions">
      <button type="button" className="media-button" data-dialog-focus ref={keep} onKeyDown={cycleActions} onClick={()=>dismiss(cancel)}>{text('取消', 'Cancel')}</button>
      <button type="button" className="media-button media-delete-confirm" ref={remove} onKeyDown={cycleActions} onClick={()=>dismiss(confirm)}>{text('确认删除', 'Confirm deletion')}</button>
    </div>
  </FileDialog>;
}

export function ConfirmDraftDeletion({title, onConfirm, method = false}: {title: string; onConfirm: () => void; method?: boolean}) {
  const {locale} = useUiLocale();
  const scope = useContext(DeletionContext);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirmLatest = useRef(onConfirm);
  const detach = scope?.detach;

  useLayoutEffect(() => { confirmLatest.current = onConfirm; }, [onConfirm]);
  useLayoutEffect(() => {
    const button = trigger.current;
    return () => { if (button) detach?.(button); };
  }, [detach]);

  const label = locale === 'zh' ? '删除' : 'Delete';
  return <button className="record-delete dashboard-action dashboard-action-destructive" type="button" ref={trigger} aria-label={label + ' ' + title} aria-haspopup="dialog"
    onClick={event => scope?.request({trigger: event.currentTarget, title, method, confirm: () => confirmLatest.current()})}>{label}</button>;
}
