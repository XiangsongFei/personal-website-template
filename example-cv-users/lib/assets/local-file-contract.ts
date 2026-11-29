import {isPdf,type AssetKind} from './contract.ts';

const mib=1024*1024;
export const localImageLimit=10*mib;
export const localPdfLimit=20*mib;
export const localStorageLimit=100*mib;
export const localMaxDimension=8192;
export const localMaxPixels=24_000_000;
export const localMaxThumbnailBytes=256*1024;

const extensions={
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', pdf:'application/pdf',
} as const;
export type LocalMime=(typeof extensions)[keyof typeof extensions];
export type LocalImageMime=Exclude<LocalMime,'application/pdf'>;

export const localFileLimit=(kind:AssetKind)=>isPdf(kind)?localPdfLimit:localImageLimit;
export const localFileAccept=(kind:AssetKind)=>isPdf(kind)?
  '.pdf,application/pdf':'.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';

export function localFileMime(kind:AssetKind,file:Pick<File,'name'|'type'>):LocalMime|undefined{
  const extension=file.name.split('.').at(-1)?.toLowerCase()??'';
  const mime=Object.hasOwn(extensions,extension)?extensions[extension as keyof typeof extensions]:undefined;
  if(!mime||!file.name.includes('.')||isPdf(kind)!==(mime==='application/pdf'))return;
  if(file.type&&file.type!==mime)return;
  return mime;
}

export function validLocalDimensions(width:number,height:number){
  return width>0&&height>0&&width<=localMaxDimension&&height<=localMaxDimension&&width*height<=localMaxPixels;
}
