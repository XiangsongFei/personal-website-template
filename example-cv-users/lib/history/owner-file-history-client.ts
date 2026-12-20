import {assetId} from '../assets/contract.ts';
import {fileRevision,ownerFileHistoryPath,readFileSlotSnapshot,fileHistoryContent} from '../assets/owner-file-history.ts';
import {exact} from '../business/protocol.mjs';
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';

export async function readOwnerFileHistory(requested:'latest'|number,scope:string,signal:AbortSignal,send=fetch){
 if(!scope||!(requested==='latest'||fileRevision(requested)))throw Error('FILE_HISTORY_UNAVAILABLE');
 signal.throwIfAborted();
 const response=await send(ownerFileHistoryPath+'/'+requested,{method:'GET',credentials:'same-origin',
   cache:'no-store',redirect:'error',signal,headers:{[workspaceScopeHeader]:scope}});
 if(response.status!==200||response.redirected||response.headers.get(workspaceScopeHeader)!==scope)
   throw Error('FILE_HISTORY_UNAVAILABLE');
 const {siteId,revision,latest,files}=exact(await response.json(),['siteId','revision','latest','files']);
 signal.throwIfAborted();
 if(!assetId(siteId)||!(latest===0||fileRevision(latest))||
   revision!==(requested==='latest'?latest:requested)||revision>latest)throw Error('FILE_HISTORY_UNAVAILABLE');
 if(revision===0&&latest===0&&Array.isArray(files)&&files.length===0)return {revision:0,latest:0,content:null};
 return {revision:Number(revision),latest:Number(latest),content:fileHistoryContent(readFileSlotSnapshot({siteId,revision,files},revision))};
}
