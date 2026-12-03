import {deny,exact} from '../business/protocol.mjs';
import {parseCatalog} from './contract.ts';

export const ownerCatalogOrigin='https://owner-file-catalog.internal.example-cv.com';
export const ownerCatalogRoutine='owner_file_catalog';
export const ownerCatalogResponseLimit=96*1024;
export const readOwnerCatalogCall=(value:unknown)=>exact(value,[]);
export function readOwnerCatalogReply(value:unknown){
  const catalog=parseCatalog(value);
  if(!catalog||catalog.capabilities.png||catalog.capabilities.pdf||catalog.capabilities.reference!==false)
    return deny('ASSET_UNAVAILABLE',503);
  return catalog;
}
