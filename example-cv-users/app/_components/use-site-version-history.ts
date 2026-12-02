'use client';

import {useEffect,useRef,useState} from 'react';
import {watchAccountSession} from '../../lib/account/session-change';
import {uuid} from '../../lib/business/protocol.mjs';
import {forgetSiteVersionOperation,requestDraftMetadata,siteVersionOperationMarker} from '../../lib/editor/draft-metadata-client';
import {parseSiteVersionBasis,siteVersionsPath} from '../../lib/editor/site-version-persistence';
import type {Content} from '../../lib/history/model';
import {invalidateRestoredWorkspaceDraft} from './workspace-draft';

type Basis=ReturnType<typeof parseSiteVersionBasis>;
type Version={id:string;name:string;createdAt:string};
type Snapshot={basis:Basis;history:Content};
type Attempt={operation:'create'|'restore';siteId:string;requestId:string;expected:Basis;name?:string;sourceVersionId?:string};
type Phase='idle'|'saving'|'unknown'|'failed'|'conflict'|'restored'|'created';
function attempt(scope:string):Attempt|undefined{
  try{
    const raw=JSON.parse(sessionStorage.getItem(siteVersionOperationMarker(scope))??'null') as Attempt|null;
    if(!raw||!uuid(raw.siteId)||!uuid(raw.requestId)||!['create','restore'].includes(raw.operation))return;
    if(raw.operation==='create'&&typeof raw.name!=='string'||raw.operation==='restore'&&!uuid(raw.sourceVersionId))return;
    return {...raw,expected:parseSiteVersionBasis(raw.expected,raw.siteId)};
  }catch{return undefined;}
}

function snapshot(value:Record<string,unknown>|undefined):Snapshot|undefined{
  if(!value||!value.basis||!value.history)return;
  const basis=value.basis as Basis;
  try{return {basis:parseSiteVersionBasis(basis,basis.siteId),history:value.history as Content};}
  catch{return undefined;}
}

export function useSiteVersionHistory(enabled:boolean,scope:string){
  const [items,setItems]=useState<Version[]>([]);
  const [next,setNext]=useState<string|null>(null);
  const [phase,setPhase]=useState<Phase>('idle');
  const [pending,setPending]=useState<Attempt>();
  const [ended,setEnded]=useState(false);
  const [epoch,reload]=useState(0);
  const current=useRef(false);
  const busy=useRef(false);

  function read(suffix:string){return requestDraftMetadata(scope,siteVersionsPath,suffix);}
  function applyList(value:Record<string,unknown>|undefined,append:boolean){
    if(!Array.isArray(value?.items))return;
    const newItems=value.items as Version[];
    setItems(prior=>append?[...prior,...newItems.filter(item=>!prior.some(row=>row.id===item.id))]:newItems);
    setNext(typeof value.next==='string'?value.next:null);
  }
  useEffect(()=>{
    if(!enabled)return;
    current.current=true;
    setPending(attempt(scope));
    const stop=watchAccountSession(()=>{
      current.current=false;
      forgetSiteVersionOperation();
      setPending(undefined);setItems([]);setEnded(true);
    },true);
    return ()=>{current.current=false;stop();};
  },[enabled,scope]);
  useEffect(()=>{
    if(!enabled||ended)return;
    let active=true;
    void read('').then(result=>{
      if(active&&current.current&&result.match&&result.status===200)applyList(result.value,false);
    });
    return ()=>{active=false;};
  // Update from the same scope after a committed create or restore.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[enabled,ended,epoch,scope]);

  async function older(){
    if(!next||!current.current||busy.current)return;
    busy.current=true;
    try{
      const result=await read('/page/'+next);
      if(current.current&&result.match&&result.status===200)applyList(result.value,true);
    }finally{busy.current=false;}
  }

  async function readSnapshot(id?:string){
    const result=await read(id?'/'+id:'/current');
    if(current.current&&result.status===200&&result.match)return snapshot(result.value);
  }

  async function submit(input:Attempt,receipt:boolean){
    if(!current.current||busy.current)return;
    busy.current=true;
    const {operation,...body}=input;
    const path=(operation==='restore'?'/restore':'')+(receipt?'/receipt':'');
    const savedState=operation==='restore'?'restored':'created';
    setPhase('saving');
    try{
      if(receipt){
        const original=attempt(scope);
        if(!original||original.requestId!==input.requestId){setPhase('failed');return;}
      }else{
        if(attempt(scope)){setPhase('unknown');return;}
        sessionStorage.setItem(siteVersionOperationMarker(scope),JSON.stringify(input));
        setPending(input);
      }
      const result=await requestDraftMetadata(scope,siteVersionsPath,path,body);
      if(!current.current)return;
      const confirmation=result.status===200&&result.match&&result.value?.state==='confirmed'&&result.value.requestId===input.requestId;
      const definitive=!receipt&&result.match&&[400,403,404,409].includes(result.status);
      if(confirmation||definitive){
        if(confirmation&&operation==='restore')
          invalidateRestoredWorkspaceDraft(scope,input.expected,parseSiteVersionBasis(result.value?.basis,input.siteId));
        if(attempt(scope)?.requestId===input.requestId)sessionStorage.removeItem(siteVersionOperationMarker(scope));
        setPending(undefined);
        if(confirmation)reload(value=>value+1);
        setPhase(confirmation?savedState:result.status===409?'conflict':'failed');
        return confirmation;
      }
      setPhase('unknown');
    }catch{if(current.current)setPhase(attempt(scope)?'unknown':'failed');}
    finally{busy.current=false;}
  }

  return {items,next,phase,pending:!!pending,older,readSnapshot,
    check:()=>pending?submit(pending,true):undefined,
    async create(name:string){
      const base=await readSnapshot();
      if(!base){setPhase('failed');return;}
      return submit({operation:'create',siteId:base.basis.siteId,expected:base.basis,requestId:crypto.randomUUID(),name},false);
    },
    restore:(sourceVersionId:string,expected:Basis)=>submit({operation:'restore',siteId:expected.siteId,
      expected,requestId:crypto.randomUUID(),sourceVersionId},false),
    clearMessage:()=>setPhase('idle'),
  };
}
