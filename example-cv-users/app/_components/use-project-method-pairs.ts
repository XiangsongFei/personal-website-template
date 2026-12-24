'use client';

import {useEffect,useEffectEvent,useMemo,useRef,useState} from 'react';
import {emptyDraft} from '../../lib/editor/draft';
import type {ProjectDraft} from '../../lib/editor/records';
import {applyTextContent,type TextSnapshot} from '../../lib/editor/resume-text';
import {requestDraftMetadata} from '../../lib/editor/draft-metadata-client';
import {methodPairMarker,methodPairsPath,parseMethodPairCommand,parseMethodPairSnapshot,
  type MethodPairCommand,type MethodPairSnapshot,type PersistedMethodPair} from '../../lib/editor/method-pair-persistence';
import {reloadInvalidWorkspace,usePreviewCapabilities} from './workspace-draft';
import type {ProjectMethodPair} from './projects-editor';

type State={scope:string;phase:'loading'|'ready'|'saving'|'failure'|'unknown'|'conflict';snapshot?:MethodPairSnapshot;attempt?:MethodPairCommand};
type Changes={scope:string|undefined;added:PersistedMethodPair[];removed:ReadonlySet<string>};
const noLinks:PersistedMethodPair[]=[];
const fromEditorID=(value:string)=>value.replace(/^local-/,'');
const toEditorID=(value:string)=>'local-'+value;

function linkExists(link:PersistedMethodPair,projects:readonly ProjectDraft[]) {
  const project=projects.find(row=>fromEditorID(row.clientId)===link.projectId);
  return !!project?.methods.zh.some(row=>fromEditorID(row.clientId)===link.zhMethodId)&&
    !!project?.methods.en.some(row=>fromEditorID(row.clientId)===link.enMethodId);
}

export function useProjectMethodPairs(scope:string|undefined,active:boolean,projects:readonly ProjectDraft[],saved:TextSnapshot|undefined) {
  const {draftMetadata,textRehearsal}=usePreviewCapabilities();
  const enabled=!!draftMetadata&&!textRehearsal;
  const scopeRef=useRef(scope);
  useEffect(()=>{scopeRef.current=scope;},[scope]);
  const [storage,setStorage]=useState<State>();
  const [changes,setChanges]=useState<Changes>();
  const state=storage?.scope===scope?storage:undefined;
  const baseline=state?.snapshot?.pairs??noLinks;
  const staged=changes?.scope===scope?changes:undefined;
  const byId=new Map([...baseline.filter(link=>!staged?.removed.has(link.id)),...(staged?.added??noLinks)].map(link=>[link.id,link]));
  const links=[...byId.values()]
    .filter(link=>linkExists(link,projects)).sort((a,b)=>a.id.localeCompare(b.id));
  const pairs=new Map<string,ProjectMethodPair[]>();
  for(const link of links) {
    const project=toEditorID(link.projectId);
    const existing=pairs.get(project)??[];
    existing.push({id:link.id,zh:toEditorID(link.zhMethodId),en:toEditorID(link.enMethodId)});
    pairs.set(project,existing);
  }
  function add(projectID:string,pair:ProjectMethodPair) {
    const link={id:pair.id,projectId:fromEditorID(projectID),zhMethodId:fromEditorID(pair.zh),enMethodId:fromEditorID(pair.en)};
    setChanges(previous=>{
      const local=previous?.scope===scope?previous:undefined;
      return {scope,added:[...(local?.added??noLinks),link],removed:local?.removed??new Set()};
    });
  }
  function remove(id:string) {
    setChanges(previous=>{
      const local=previous?.scope===scope?previous:undefined;
      return {scope,added:(local?.added??noLinks).filter(link=>link.id!==id),removed:new Set([...(local?.removed??[]),id])};
    });
  }
  async function refresh() {
    if(!enabled||!scope||scopeRef.current!==scope||state?.phase==='loading'||state?.phase==='saving'||state?.attempt)return;
    setStorage({scope,phase:'loading'});
    const result=await requestDraftMetadata(scope,methodPairsPath);
    if(scopeRef.current!==scope)return;
    if(result.value?.code==='WORKSPACE_CHANGED'||result.status===401)return reloadInvalidWorkspace();
    try {
      if(result.status!==200||!result.match)throw Error('METHOD_PAIR_READ');
      const snapshot=parseMethodPairSnapshot(result.value);
      let attempt;
      try {
        const raw=sessionStorage.getItem(methodPairMarker(scope));
        if(raw)attempt=parseMethodPairCommand(JSON.parse(raw));
      } catch { /* Invalid local metadata is never dispatched. */ }
      setStorage({scope,snapshot,phase:attempt?.siteId===snapshot.siteId?'unknown':'ready',
        attempt:attempt?.siteId===snapshot.siteId?attempt:undefined});
    } catch {setStorage({scope,phase:'failure'});}
  }
  const load=useEffectEvent(()=>{if(active&&enabled&&!state)void refresh();});
  useEffect(()=>{load();},[scope,active,enabled]);
  const savedProjects=useMemo(()=>saved?.section==='projects'?applyTextContent(emptyDraft,'projects',saved.content).projects:[],[saved]);
  const dirty=JSON.stringify(links)!==JSON.stringify(baseline);
  const ready=!!saved?.revision&&saved.siteId===state?.snapshot?.siteId&&links.every(link=>linkExists(link,savedProjects));

  async function save() {
    const snapshot=state?.snapshot;
    if(!enabled||!scope||scopeRef.current!==scope||!snapshot||state.phase==='saving'||state.phase==='conflict')return;
    let attempt=state.attempt;
    const checking=!!attempt;
    if(!attempt) {
      if(!ready||!dirty||!saved)return;
      try {
        attempt=parseMethodPairCommand({siteId:snapshot.siteId,requestId:crypto.randomUUID(),expectedRevision:snapshot.revision,
          projectRevision:saved.revision,pairs:links});
        sessionStorage.setItem(methodPairMarker(scope),JSON.stringify(attempt));
      } catch {return setStorage({scope,phase:'failure',snapshot});}
    }
    setStorage({scope,phase:'saving',snapshot,attempt});
    const result=await requestDraftMetadata(scope,methodPairsPath,checking?'/receipt':'',attempt);
    if(scopeRef.current!==scope)return;
    if(result.value?.code==='WORKSPACE_CHANGED'||result.status===401)return reloadInvalidWorkspace();
    if(result.status===200&&result.match&&result.value?.state==='saved'&&result.value.requestId===attempt.requestId) {
      try {
        const committed=parseMethodPairSnapshot(result.value.snapshot);
        if(committed.siteId!==attempt.siteId||committed.revision!==attempt.expectedRevision+1||
          committed.projectRevision!==attempt.projectRevision||JSON.stringify(committed.pairs)!==JSON.stringify(attempt.pairs))
          throw Error('METHOD_PAIR_RECEIPT');
        sessionStorage.removeItem(methodPairMarker(scope));
        setChanges(previous=>previous===changes?undefined:previous);
        return setStorage({scope,phase:'ready',snapshot:committed.revision<snapshot.revision?snapshot:committed});
      } catch { /* Keep the original key for a later read. */ }
    }
    if(!checking&&result.status===409&&result.match) {
      try {sessionStorage.removeItem(methodPairMarker(scope));} catch { /* Keep local marker if storage is unavailable. */ }
      return setStorage({scope,phase:'conflict',snapshot});
    }
    setStorage({scope,phase:'unknown',snapshot,attempt});
  }
  const persistence=enabled?{phase:state?.phase??'loading',ready,dirty,hasAttempt:!!state?.attempt,save,refresh}:undefined;
  return {pairs,add,remove,persistence};
}
