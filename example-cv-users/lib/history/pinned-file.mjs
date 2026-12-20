// Same-origin consumer of the existing independently authorized Owner content API.
// No catalog/latest fallback; old references without a complete pin remain unavailable.
import {expectedAssetNativeVersionHeader,expectedAssetObjectVersionHeader,confirmedAssetNativeVersionHeader,confirmedAssetObjectVersionHeader} from '../assets/contract.ts';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
export function historyFilePin(file){
 const p=file?.pin;
 if(!p||!uuid(p.assetId)||!uuid(p.objectVersion)||!uuid(file.version)||
 !/^[a-f0-9]{64}$/.test(p.sha256)||!Number.isSafeInteger(p.size)||p.size<1)return;
 const pdf=file.slot==='pdf-zh'||file.slot==='pdf-en';
 if(!(pdf||file.slot==='avatar'||/^project:[a-f0-9-]{36}$/.test(file.slot))||p.size>(pdf?5242880:65536))return;
 return {assetId:p.assetId,nativeVersion:file.version,objectVersion:p.objectVersion,sha256:p.sha256,size:p.size,mime:pdf?'application/pdf':'image/png'};
}
export async function readPinnedHistoryFile(file,{scope,signal,fetch:send=globalThis.fetch,isCurrent=()=>true}){
 const pin=historyFilePin(file);if(!pin||typeof scope!=='string'||!scope||signal?.aborted||!isCurrent())throw Error('HISTORY_FILE_UNAVAILABLE');
 const response=await send('/api/files/'+pin.assetId+'/content',{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
 headers:{'X-Workspace-Draft-Scope':scope,'x-asset-expected-sha256':pin.sha256,[expectedAssetNativeVersionHeader]:pin.nativeVersion,[expectedAssetObjectVersionHeader]:pin.objectVersion}});
 const reject=async()=>{await response.body?.cancel().catch(()=>{});throw Error('HISTORY_FILE_UNAVAILABLE');};
 if(response.status!==200||response.redirected||response.headers.get('X-Workspace-Draft-Scope')!==scope||response.headers.get('content-type')!==pin.mime||
 response.headers.get(confirmedAssetNativeVersionHeader)!==pin.nativeVersion||
 response.headers.get(confirmedAssetObjectVersionHeader)!==pin.objectVersion)return reject();
 const reader=response.body?.getReader();if(!reader)return reject();const chunks=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(signal?.aborted||!isCurrent())throw Error();if(done)break;length+=value.length;if(length>pin.size)throw Error();chunks.push(value);}
 if(length!==pin.size)throw Error();const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(digest!==pin.sha256||signal?.aborted||!isCurrent())throw Error();return new Blob([bytes],{type:pin.mime});
 }catch{await reader.cancel().catch(()=>{});throw Error('HISTORY_FILE_UNAVAILABLE');}finally{reader.releaseLock();}
}
