// All inputs are local synthetic fixtures. Report only the first differing
// scalar for a fixed keyword, never a complete clipboard string.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {auditPdf} from './text-audit.mjs';

const terms=['个人简历','教育经历','工作经历','项目经历','项目实践','职业发展','Résumé'];
const compact=s=>s.replace(/\s/gu,'');
const code=c=>c?'U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0'):null;
const count=(s,k)=>s.split(k).length-1;
const readerNames=['Safari','Preview','Chromium','Chrome','Firefox'];
const numeric=v=>Number.isSafeInteger(v)&&v>=0;
function check(ok){if(!ok)throw Error('INVALID_SYNTHETIC_CHECK');}
export function compareCopy(term,copied){
 check(terms.includes(term));
 if(copied===null)return {status:'NOT RUN'};
 check(typeof copied==='string'&&copied.length<=64);
 if(copied===term)return {status:'PASS'};
 const left=[...term],right=[...copied];
 let index=0;
 while(index<left.length&&left[index]===right[index])index++;
 const label=compact(copied)===term?'spacing':
  copied.replace(/[\u200B-\u200D\u2060\uFEFF]/gu,'')===term?'invisible':
  copied.normalize('NFC')===term?'canonical':copied.normalize('NFKC')===term?'compatibility':
  right.length<left.length?'missing':right.length>left.length?'extra':'different';
 return {status:'FAIL',label,index,expected:code(left[index]),received:code(right[index])};
}
const digest=value=>createHash('sha256').update(value).digest('hex');
export function template(input,bytes){
 check(input?.fixture==='ecv-print-synthetic-v1'&&Array.isArray(input.pages)&&input.pages.length>0&&
  input.pages.every(p=>typeof p==='string'&&compact(p))&&
  ['control','tracking','pingfang','latin','no-ligatures'].includes(input.variant));
 check(bytes instanceof Uint8Array&&bytes.length>0);
 const rows=terms.flatMap(term=>{
  const wanted=input.pages.reduce((n,page)=>n+count(compact(page),term),0);
  return wanted?[{term,wanted,typedHits:null,pastedHits:null,copied:null}]:[];
 });
 check(rows.length>0);
 return {fixture:'ecv-reader-observation-v1',variant:input.variant,reference:digest(JSON.stringify(input.pages)),pdf:digest(bytes),reader:null,readerVersion:null,
  systemVersion:null,paper:null,rows};
}
export function compareReader(input,bytes,audit,observations){
 const reference=template(input,bytes);
 const o=observations;
 check(o?.pdf===reference.pdf&&o.reference===reference.reference);
 check(o?.fixture===reference.fixture&&o.variant===reference.variant&&Array.isArray(o.rows)&&o.rows.length===reference.rows.length);
 check((o.reader===null||readerNames.includes(o.reader))&&(o.paper===null||['A4','Letter'].includes(o.paper)));
 for(const version of [o.readerVersion,o.systemVersion])check(version===null||
  (typeof version==='string'&&/^\d{1,5}(?:\.\d{1,6}){0,5}$/.test(version)));
 const ready=[o.reader,o.paper,o.readerVersion,o.systemVersion].every(v=>v!==null);
 const rows=reference.rows.map(({term,wanted},i)=>{
  const item=o.rows[i];
  check(item?.term===term&&item.wanted===wanted);
  const copy=compareCopy(term,item.copied);
  const hits=[item.typedHits,item.pastedHits];
  check(hits.every(n=>n===null||numeric(n)));
  const status=copy.status==='FAIL'||hits.some(n=>n!==null&&n!==wanted)?'FAIL':
   copy.status==='NOT RUN'||hits.includes(null)?'NOT RUN':'PASS';
  // Optional #330 detail stays separate from the original ordered-text gate.
  const signals=audit.pages.flatMap(p=>(p.keywords??[]).filter(k=>k.term===term).map(k=>({page:p.page,signal:k.signal})));
  return {term,wanted,copy,typedHits:item.typedHits,pastedHits:item.pastedHits,status,signals};
 });
 const status=!audit.ok||rows.some(r=>r.status==='FAIL')?'FAIL':
  !ready||rows.some(r=>r.status!=='PASS')?'PARTIAL':'PASS';
 return {variant:o.variant,reference:o.reference,pdf:o.pdf,paper:o.paper,reader:o.reader,readerVersion:o.readerVersion,
  systemVersion:o.systemVersion,orderedText:audit.ok,pages:audit.pages.length,rows,status};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [mode,file,pdf,measurements]=process.argv.slice(2);
  check((mode==='--template'&&process.argv.length===5)||(mode==='--synthetic'&&process.argv.length===6));
  const json=async p=>JSON.parse(await readFile(p,'utf8'));
  const input=await json(file),bytes=await readFile(pdf);
  if(mode==='--template')console.log(JSON.stringify(template(input,bytes),null,2));
  else{
   const report=compareReader(input,bytes,await auditPdf(input,bytes),await json(measurements));
   console.log(JSON.stringify(report,null,2));
   process.exitCode=report.status==='PASS'?0:report.status==='FAIL'?1:2;
  }
 }catch(error){
  console.error('Synthetic reader input or PDF rejected',error.name);
  process.exitCode=3;
 }
}
