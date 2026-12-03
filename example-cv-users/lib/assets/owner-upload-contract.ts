import {deny,exact} from '../business/protocol.mjs';
import {assetId,filesPath} from './contract.ts';

export const ownerUploadOrigin='https://owner-file-upload.internal.example-cv.com';
export const ownerUploadCapabilitiesPath=filesPath+'/upload/capabilities';

export function readOwnerUploadCapabilities(value:unknown):{siteId:string;png:boolean;pdf:boolean}{
  const {siteId,png,pdf}=exact(value,['siteId','png','pdf']);
  if(!assetId(siteId)||typeof png!=='boolean'||typeof pdf!=='boolean')return deny('ASSET_UNAVAILABLE',503);
  return {siteId,png,pdf};
}
