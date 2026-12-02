import {workspaceScopeHeader} from './introduction-dto';

export async function requestDraftMetadata(scope:string,resource:string,suffix='',command?:object) {
  try {
    const response=await fetch(resource+suffix,{
      method:command?'POST':'GET',cache:'no-store',credentials:'same-origin',redirect:'error',
      headers:{[workspaceScopeHeader]:scope,...(command?{'Content-Type':'application/json'}:{})},
      ...(command?{body:JSON.stringify(command)}:{}),
    });
    const raw:unknown=await response.json();
    const value=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:undefined;
    return {status:response.status,match:response.headers.get(workspaceScopeHeader)===scope,value};
  } catch {return {status:503,match:false,value:undefined};}
}

export const siteVersionOperationMarker=(scope:string)=>'ecv:j5-version:'+scope;

export function forgetSiteVersionOperation(except?:string){
  try{
    for(const key of Object.keys(sessionStorage)){
      if(key.startsWith(siteVersionOperationMarker(''))&&key!==siteVersionOperationMarker(except??''))
        sessionStorage.removeItem(key);
    }
  }catch{/* The operation is never dispatched if the browser cannot reserve its key. */}
}
