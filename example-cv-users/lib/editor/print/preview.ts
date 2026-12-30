import {watchAccountSession} from '../../account/session-change';
import {workspaceScopeHeader} from '../introduction-dto';
import {watchSavedPreviewChanges} from '../saved-preview-change';
import {parseSavedPreview,sameSavedPreview,savedPreviewPath,type SavedPreviewSnapshot} from '../saved-preview';
import {checkProductSession} from '../session-check';
import {printModel,type PrintOptions} from './model.ts';
import {checkReferences,loadPictures,type PictureChoice} from './pictures';
import {renderPaper} from './paper';

async function read(scope:string,signal:AbortSignal){
  if(await checkProductSession(scope)!=='confirmed')throw Error('SESSION_CHANGED');
  async function request(method:'GET'|'HEAD'){
    const r=await fetch(savedPreviewPath,{method,credentials:'same-origin',redirect:'error',cache:'no-store',
      headers:{[workspaceScopeHeader]:scope},signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    if(!r.ok||r.headers.get(workspaceScopeHeader)!==scope||r.headers.get('X-Workspace-Session-Renewal')==='required')
      throw Error('PREVIEW_UNAVAILABLE');
    return r;
  }
  const data=await (await request('GET')).json() as {state?:unknown;snapshot?:unknown}|null;
  const snapshot=data?.state==='ready'?parseSavedPreview(data.snapshot):undefined;
  if(!snapshot)throw Error('PREVIEW_INCOMPLETE');
  await request('HEAD');
  signal.throwIfAborted();
  return snapshot;
}

// The future entry supplies a fresh same-origin blank window, never a live editor.
export async function openSavedPrint(target:Window,scope:string,options:PrintOptions,expected:SavedPreviewSnapshot,choice?:PictureChoice){
  if(target===window||target.closed||target.location.href!=='about:blank'||target.document.body.childElementCount)
    throw Error('NEW_PREVIEW_REQUIRED');
  const doc=target.document;
  const urls=new Set<string>();
  const controller=new AbortController();
  const signal=controller.signal;
  function clear(){
    if(signal.aborted)return;
    controller.abort();stopSession();stopSaved();
    urls.forEach(url=>URL.revokeObjectURL(url));urls.clear();
    if(!target.closed)doc.body.replaceChildren();
  }
  const stopSession=watchAccountSession(clear,true);
  const stopSaved=watchSavedPreviewChanges(scope,false,clear);
  target.addEventListener('pagehide',clear,{signal});
  window.addEventListener('pagehide',clear,{signal});
  try{
    const first=await read(scope,signal);
    signal.throwIfAborted();
    if(!sameSavedPreview(first,expected))throw Error('PREVIEW_CHANGED');
    if(choice&&choice.catalog.siteId!==first.siteId)throw Error('FILES_CHANGED');
    const slots=new Set(printModel(first,options).rows.flatMap(r=>r.pictureSlot?[r.pictureSlot]:[]));
    const images=choice?await loadPictures(scope,choice,slots,urls,signal):undefined;
    signal.throwIfAborted();
    if(target.closed||target.document!==doc)throw Error('PREVIEW_UNAVAILABLE');
    const pages=renderPaper(doc,first,options,images);
    if(images){
      await Promise.all(Array.from(doc.images,img=>img.decode()));
      signal.throwIfAborted();
    }
    let busy=false;
    return {pages,clear,async print(){
      if(busy||target.closed||signal.aborted)throw Error('PREVIEW_UNAVAILABLE');
      busy=true;
      try{
        if(choice)await checkReferences(scope,choice.catalog,signal);
        const fresh=await read(scope,signal);
        if(!sameSavedPreview(first,fresh))throw Error('PREVIEW_CHANGED');
        signal.throwIfAborted();
        if(target.closed||target.document!==doc)throw Error('PREVIEW_UNAVAILABLE');
        target.print();
      }catch(error){clear();throw error;}
      finally{busy=false;}
    }};
  }catch(error){clear();throw error;}
}
