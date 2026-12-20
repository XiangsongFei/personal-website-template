import {assetId,assetLimit,assetSha256,filename,filesPath,maxFiles,slotKind} from './contract.ts';
import {deny,exact} from '../business/protocol.mjs';
import type {Content} from '../history/model.ts';

export const ownerFileHistoryPath=filesPath+'/history';
export const fileHistoryResponseLimit=96*1024;
export const fileRevision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
export function fileHistoryRequest(path:string):'latest'|number|undefined {
 const part=path.slice(ownerFileHistoryPath.length+1);
 if(!path.startsWith(ownerFileHistoryPath+'/'))return;
 if(part==='latest')return part;
 if(/^[1-9][0-9]{0,15}$/.test(part)&&fileRevision(Number(part)))return Number(part);
}
export function readFileSlotSnapshot(value:unknown,revision:number,siteId?:string){
 const row=exact(value,['siteId','revision','files']);
 if(!assetId(row.siteId)||(siteId!==undefined&&row.siteId!==siteId)||!fileRevision(revision)||
    row.revision!==revision||!Array.isArray(row.files)||row.files.length>maxFiles)
   return deny('ASSET_UNAVAILABLE',503);
 const slots=new Set<string>();
 const files=(row.files as unknown[]).map((item:unknown)=>{
   const f=exact(item,['slot','assetId','nativeVersion','objectVersion','size','sha256','kind','displayName']);
   const kind=slotKind(f.slot),name=filename(f.displayName);
   if(!kind||f.kind!==kind||!name||name!==f.displayName||slots.has(f.slot)||!assetId(f.assetId)||
      !assetId(f.nativeVersion)||!assetId(f.objectVersion)||!assetSha256(f.sha256)||
      !fileRevision(f.size)||f.size>assetLimit(kind))return deny('ASSET_UNAVAILABLE',503);
   slots.add(f.slot);
   return {slot:f.slot,assetId:f.assetId,nativeVersion:f.nativeVersion,objectVersion:f.objectVersion,
     size:f.size,sha256:f.sha256,kind,displayName:name};
 });
 return {siteId:row.siteId,revision,files};
}
export async function resolveFileHistory(
 requested:'latest'|number,readCatalog:()=>Promise<{siteId:string;revision:number}>,
 readExact:(revision:number)=>Promise<unknown>,
){
 const catalog=await readCatalog();
 const latest=catalog.revision;
 if(!assetId(catalog.siteId)||!(latest===0||fileRevision(latest)))return deny('ASSET_UNAVAILABLE',503);
 const revision=requested==='latest'?latest:requested;
 if(requested==='latest'&&revision===0)return {siteId:catalog.siteId,revision:0,latest,files:[]};
 if(!fileRevision(revision)||revision>latest)return deny('NOT_FOUND',404);
 // An exact revision never substitutes catalog/current files, including after replacements.
 const snapshot=readFileSlotSnapshot(await readExact(revision),revision,catalog.siteId);
 return {siteId:snapshot.siteId,revision,latest,files:snapshot.files};
}
export function fileHistoryContent(snapshot:ReturnType<typeof readFileSlotSnapshot>):Content{
 return {fields:[],groups:[],files:snapshot.files.map(file=>({slot:file.slot,name:file.displayName,
   version:file.nativeVersion,pin:{assetId:file.assetId,objectVersion:file.objectVersion,size:file.size,sha256:file.sha256}}))};
}
