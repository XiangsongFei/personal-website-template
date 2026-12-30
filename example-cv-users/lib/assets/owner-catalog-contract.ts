import {deny,exact} from '../business/protocol.mjs';
import {parseCatalog} from './contract.ts';

export const ownerCatalogOrigin='https://owner-file-catalog.internal.example-cv.com';
export const ownerCatalogRoutine='owner_file_catalog';
export const ownerCatalogResponseLimit=96*1024;
export const readOwnerCatalogCall=(value:unknown)=>exact(value,[]);
export function readOwnerCatalogReply(value:unknown,profile?:'png-v2'){
  const input=value as {capabilities?:Record<string,unknown>};
  if(input?.capabilities?.photoProfile!==undefined&&!profile)return deny('ASSET_UNAVAILABLE',503);
  const catalog=parseCatalog(profile&&input?.capabilities?
    {...input,capabilities:{...input.capabilities,photoProfile:profile}}:value);
  if(!catalog||catalog.capabilities.png||catalog.capabilities.pdf||catalog.capabilities.reference!==false)
    return deny('ASSET_UNAVAILABLE',503);
  return catalog;
}
