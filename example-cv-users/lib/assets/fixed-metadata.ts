import {assetId,assetKind,assetLimit,assetSha256} from './contract.ts';
import {exact} from '../business/protocol.mjs';

const fields=['version','uid','sessionId','siteId','assetId','kind','size','sha256','objectVersion','nativeVersion'];
// v1 is the installed native-only response. A new provider requires an
// explicit v2 response from the authorized repository, never client input.
export function readFixedAssetMetadata(value:unknown,id:string,digest:string,profile?:"png-v2"){
 const version=(value as {version?:unknown}|null)?.version;
 if(version!==1&&version!==2)throw Error('INVALID_FILE_PIN');
 const row=exact(value,version===1?fields:[...fields,'backend']);
 const backend=version===1?'native':row.backend;
 const {uid,sessionId,siteId,objectVersion,nativeVersion,kind,size}=row;
 if((backend!=='native'&&backend!=='r2')||row.assetId!==id||row.sha256!==digest||!assetId(id)||!assetSha256(digest)||
   !assetId(uid)||!assetId(sessionId)||!assetId(siteId)||!assetId(objectVersion)||!assetId(nativeVersion)||
   !assetKind(kind)||typeof size!=='number'||!Number.isSafeInteger(size)||size<1||size>assetLimit(kind,backend==='r2'?profile:undefined))throw Error('INVALID_FILE_PIN');
 return {version,backend:backend as 'native'|'r2',uid,sessionId,siteId,objectVersion,nativeVersion,kind,size};
}
