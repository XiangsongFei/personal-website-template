export const j6OwnerPath='/api/sites/publication/releases';

export type FullPublicationCommand={
  siteId:string;
  requestId:string;
  action:'publish'|'withdraw';
  publicationRevision:number;
  sourceVersionId:string|null;
};

export type FullPublicationStatus={
  siteId:string;
  revision:number;
  snapshotId:string|null;
  sourceVersionId:string|null;
  verifiedOrigin:string|null;
};

export function fullPublicationState(status:FullPublicationStatus){
  return status.snapshotId?'published':status.revision?'withdrawn':'unpublished';
}

export const fullPublicationMarker=(scope:string)=>'ecv:j6-release:'+scope;
export const addressRenameMarker=(scope:string)=>'ecv:s5-address-rename:'+scope;
export function forgetFullPublication(except?:string){
  try{
    for(const key of Object.keys(sessionStorage)){
      if((key.startsWith(fullPublicationMarker(''))&&key!==fullPublicationMarker(except??''))||
        (key.startsWith(addressRenameMarker(''))&&key!==addressRenameMarker(except??'')))sessionStorage.removeItem(key);
    }
  }catch{/* The next scope cannot load a marker that the browser cannot read. */}
}
