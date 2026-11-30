'use client';

import {useEffect,useRef,useSyncExternalStore} from 'react';
import {useRouter} from 'vinext/shims/navigation';
import {watchAccountSession} from '../../lib/account/session-change';
import {reloadInvalidWorkspace} from './workspace-draft';

import {hasSettingsHash,settingsOriginKey,withSettingsHash} from '../../lib/editor/website-settings-location';
const entryKey='exampleCvWebsiteSettings';
const change='examplecv:website-settings';
const workspacePaths=new Set(['/dashboard','/dashboard/website','/dashboard/editor','/dashboard/history','/dashboard/files','/account','/change-password']);

type Entry={scope:string;id:string;url:string;closing:boolean};

function subscribe(listener:()=>void){
  const events=['popstate','hashchange',change];
  for(const event of events)window.addEventListener(event,listener);
  return ()=>{for(const event of events)window.removeEventListener(event,listener);};
}
const locationSnapshot=()=>location.href;
const serverSnapshot=()=>'';

export function useWebsiteSettingsNavigation(scope:string|undefined,direct:boolean){
  const router=useRouter();
  const entry=useRef<Entry>(undefined);
  const invalidScope=useRef<string>(undefined);
  useEffect(()=>scope?watchAccountSession(()=>{
    invalidScope.current=scope;
    if(direct||hasSettingsHash(location.hash))reloadInvalidWorkspace();
  },true):undefined,[scope,direct]);
  const href=useSyncExternalStore(subscribe,locationSnapshot,serverSnapshot);
  const hash=href?new URL(href).hash:'';
  const open=!!scope&&(direct||hasSettingsHash(hash));
  function show(){
    if(scope&&invalidScope.current===scope){reloadInvalidWorkspace();return;}
    if(!scope||open||document.documentElement.hasAttribute('data-workspace-verifying'))return;
    const url=new URL(location.href);
    if(!workspacePaths.has(url.pathname))return;
    url.hash=withSettingsHash(url.hash);
    const id=crypto.randomUUID();
    // Revalidate the source on traversal even when it is a mounted editor entry.
    history.replaceState({...history.state,[settingsOriginKey]:true},'');
    // Store only an opaque marker on the overlay entry. UI state stays in memory.
    history.pushState({[entryKey]:id},'',url);
    entry.current={id,scope,url:url.href,closing:false};
    window.dispatchEvent(new Event(change));
  }
  function close(){
    if(document.documentElement.hasAttribute('data-workspace-verifying'))return;
    const current=entry.current;
    if(current&&current.scope===scope&&current.url===location.href&&history.state?.[entryKey]===current.id){
      if(current.closing)return;
      current.closing=true;
      history.back();
      return;
    }
    router.replace('/dashboard/website');
  }
  // A forward traversal can reopen the same entry after a previous close.
  useEffect(()=>subscribe(()=>{
    const current=entry.current;
    if(current&&current.url!==location.href)current.closing=false;
  }),[]);
  return {open,show,close,ready:!!href};
}
