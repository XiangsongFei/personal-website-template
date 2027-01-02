import {searchTrace} from './keyword.mjs';
// Offline, synthetic fixture only. Never log document contents, names or file paths.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const compact=text=>text.replace(/\s+/gu,'');
const code=char=>char?'U+'+char.codePointAt(0).toString(16).toUpperCase().padStart(4,'0'):null;
export function auditText(expected,read){
 const left=compact(expected),right=compact(read);
 const before=Array.from(left),after=Array.from(right);
 const first=Array.from({length:Math.max(before.length,after.length)}).findIndex((_,i)=>before[i]!==after[i]);
 return {
  raw:expected===read,ordered:left===right,nfc:left.normalize('NFC')===right.normalize('NFC'),
  nfkc:left.normalize('NFKC')===right.normalize('NFKC'),
  expected:before.length,received:after.length,
  first:first<0?null:{index:first,expected:code(before[first]),received:code(after[first])},
 };
}
export async function auditPdf(expected,bytes){
 if(expected?.fixture!=='ecv-print-synthetic-v1'||!Array.isArray(expected.pages)||
    !expected.pages.length||expected.pages.some(x=>typeof x!=='string'||!compact(x)))throw Error('SYNTHETIC_EXPECTATION_REQUIRED');
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),disableFontFace:true,isEvalSupported:false,stopAtErrors:true});
 try{
  const doc=await task.promise;
  const pages=[];
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i);
   // The default reader normalizes some CJK characters. Request raw glyph mappings.
   const text=await page.getTextContent({disableNormalization:true});
   const runs=text.items.filter(item=>typeof item.str==='string');
   const fonts=new Set(runs.map(item=>item.fontName));
   const audit=auditText(expected.pages[i-1]??'',runs.map(x=>x.str).join(''));
   pages.push({page:i,fonts:fonts.size,keywords:searchTrace(expected.pages[i-1]??"",runs.map(x=>x.str)),...audit});
  }
  return {expectedPages:expected.pages.length,pages,
   ok:pages.length===expected.pages.length&&pages.every(p=>p.ordered&&p.received>0)};
 }finally{await task.destroy();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==5||process.argv[2]!=='--synthetic')throw Error('Use --synthetic expected.json output.pdf');
 const result=await auditPdf(JSON.parse(await readFile(process.argv[3],'utf8')),await readFile(process.argv[4]));
 console.log(JSON.stringify(result,null,2));
 if(!result.ok)process.exitCode=1;
}
