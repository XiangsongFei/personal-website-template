import {watchAccountSession} from '../account/session-change.ts';
import {ownerQualificationActivityInterval,ownerQualificationActivityPath} from '../business/owner-qualification-contract.mjs';
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';

export function watchOwnerQualificationActivity(scope:string){
  const lifetime=new AbortController();
  let nextCheck=0;
  const onActivity=(event:Event)=>{
    const target=event.target as HTMLElement|null;
    if(!event.isTrusted||!target?.closest?.('.editor-pane [data-edit-field]'))return;
    if(lifetime.signal.aborted||document.visibilityState!=='visible')return;
    const now=performance.now();
    if(now<nextCheck)return;
    nextCheck=now+ownerQualificationActivityInterval;
    void fetch(ownerQualificationActivityPath,{
      method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{[workspaceScopeHeader]:scope},signal:lifetime.signal,
    }).catch(()=>{});
  };
  const stop=watchAccountSession(()=>lifetime.abort(),true);
  window.addEventListener('input',onActivity,{passive:true,capture:true,signal:lifetime.signal});
  return ()=>{
    lifetime.abort();
    stop();
  };
}
