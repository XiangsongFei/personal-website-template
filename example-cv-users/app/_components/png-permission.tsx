'use client';
import {useEffect,useState} from 'react';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto';
import {useUiLocale} from './ui-locale';

declare const __ECV_TEST_COMPOSITION__:boolean;
export const imageReview=typeof __ECV_TEST_COMPOSITION__!=='undefined'&&__ECV_TEST_COMPOSITION__;
export function ImagePermission({slot,asset,scope}:{slot:string;asset?:string;scope:string}){
 const {locale}=useUiLocale();
 const label=(zh:string,en:string)=>locale==='zh'?zh:en;
 const [state,set]=useState<{granted:boolean;visible:boolean;previous:boolean;reissue?:string}>();
 const [pending,lock]=useState(false),[problem,fail]=useState(false);
 const [reload,refresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  async function read(){
   const r=await fetch('/api/image-consent?slot='+encodeURIComponent(slot),{headers:{[workspaceScopeHeader]:scope},cache:'no-store',redirect:'error',signal:controller.signal});
   if(!r.ok)throw Error('unavailable');
   const data=await r.json();
   if(!data||typeof data!=='object'||('granted' in data&&typeof data.granted!=='string')||
    ('visible' in data&&typeof data.visible!=='string'))throw Error('invalid permission');
   if(!controller.signal.aborted){set({reissue:'reissue' in data&&typeof data.reissue==='string'?data.reissue:undefined,previous:'visible' in data&&!!data.visible&&asset!==data.visible,granted:!!asset&&'granted' in data&&data.granted===asset,visible:'visible' in data&&!!data.visible});fail(false);}
  }
  read().catch(()=>{if(!controller.signal.aborted)fail(true);});
  return ()=>controller.abort();
 },[asset,slot,scope,reload]);
 async function change(grant:boolean,reissue?:string){
  if(pending||!state)return;
  lock(true);
  try{
   const r=await fetch('/api/image-consent',{method:'POST',headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope},cache:'no-store',redirect:'error',body:JSON.stringify({slot,asset:asset??null,grant,reissue})});
   if(!r.ok)throw Error('unavailable');
   set(undefined);refresh(i=>i+1);
  }catch{fail(true);}
  finally{lock(false);}
 }
 if(problem)return <button type="button" onClick={()=>refresh(i=>i+1)}>{label('授权状态未确认，重新读取','Recheck image permission')}</button>;
 if(!state||(!asset&&!state.visible))return null;
 return <div>
 {asset&&<label><input type="checkbox" data-image-grant checked={state.granted} disabled={pending} onChange={e=>void change(e.currentTarget.checked)}/>
 {label('允许下次主动发布时使用此图','Include this image on next manual publication')}</label>}
 {asset&&state.granted&&!state.visible&&state.reissue&&<button className="media-button" type="button" disabled={pending} onClick={()=>void change(true,state.reissue)}>{label('仅重新发布此图，保留其他内容','Republish only this image and keep other content')}</button>}
 {state.previous&&<p>{label('网站仍显示旧图。可立即停止展示，或在下次主动发布时更新。','The old image is still visible. Stop sharing now or update it on your next publication.')}</p>}
 {state.visible&&<button className="media-button media-button-subtle" type="button" disabled={pending} onClick={()=>void change(false)}>{label('停止网站展示','Stop showing on site')}</button>}
 </div>;
}
