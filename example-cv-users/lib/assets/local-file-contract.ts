import {isPdf,type AssetKind} from './contract.ts';

const mib=1024*1024;
export const localImageLimit=10*mib;
export const localPdfLimit=20*mib;
export const localStorageLimit=100*mib;
export const localMaxDimension=8192;
export const localMaxPixels=24_000_000;
export const localMaxThumbnailBytes=256*1024;

const extensions={
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp',
  heic:'image/heic', heif:'image/heif', pdf:'application/pdf',
} as const;
export type LocalMime=(typeof extensions)[keyof typeof extensions];
export type LocalImageMime=Exclude<LocalMime,'application/pdf'>;
export type HeifMime='image/heic'|'image/heif';
export type LocalFileKind=AssetKind|'pdf';
export const localPdfRejections=['pdf-invalid','pdf-format','pdf-structure','pdf-encrypted','pdf-annotations','pdf-active','pdf-pages','pdf-read','pdf-unavailable'] as const;
export type LocalPdfRejection=(typeof localPdfRejections)[number];
export type LocalFileFailure='format'|'mismatch'|'size'|'dimensions'|'image-invalid'|'thumbnail'|
  'heif-unsupported'|'heif-unavailable'|LocalPdfRejection|'full'|'filename'|'unavailable';
export function isLocalPdfRejection(value:unknown):value is LocalPdfRejection {
  return localPdfRejections.some(reason=>reason===value);
}
export const isHeifMime=(type:LocalMime):type is HeifMime=>type==='image/heic'||type==='image/heif';
export const isLocalPdf=(kind:LocalFileKind)=>kind==='pdf'||isPdf(kind);
export const localFileFitsSlot=(kind:LocalFileKind,slotKind:AssetKind)=>kind===slotKind||
  !isLocalPdf(kind)&&!isPdf(slotKind)||kind==='pdf'&&isPdf(slotKind);

export const localFileLimit=(kind:LocalFileKind)=>isLocalPdf(kind)?localPdfLimit:localImageLimit;
export const localFileAccept=(kind:LocalFileKind)=>Object.entries(extensions)
  .filter(([,mime])=>isLocalPdf(kind)===(mime==='application/pdf'))
  .flatMap(([extension,mime])=>['.'+extension,mime])
  .filter((value,index,all)=>all.indexOf(value)===index).join(',');

export function identifyLocalFile(kind:LocalFileKind,file:Pick<File,'name'|'type'>):{mime:LocalMime}|{reason:'format'|'mismatch'}{
  const extension=file.name.split('.').at(-1)?.toLowerCase()??'';
  const mime=Object.hasOwn(extensions,extension)?extensions[extension as keyof typeof extensions]:undefined;
  if(!mime||!file.name.includes('.')||isLocalPdf(kind)!==(mime==='application/pdf'))return {reason:'format'};
  if(isHeifMime(mime)&&(file.type==='image/heic'||file.type==='image/heif'))return {mime:file.type};
  if(file.type&&file.type!==mime)return {reason:'mismatch'};
  return {mime};
}

export function localFileMime(kind:LocalFileKind,file:Pick<File,'name'|'type'>):LocalMime|undefined{
  const result=identifyLocalFile(kind,file);
  return 'mime' in result?result.mime:undefined;
}

export function validLocalDimensions(width:number,height:number){
  return width>0&&height>0&&width<=localMaxDimension&&height<=localMaxDimension&&width*height<=localMaxPixels;
}
