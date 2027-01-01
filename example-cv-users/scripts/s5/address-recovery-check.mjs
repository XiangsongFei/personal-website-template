// Compare two independently obtained, pseudonymized release manifests.
// Never open a reader or perform a database action. A single restored copy
// cannot prove that it is current. Only a distinct operator supplies the floor.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const positive=value=>Number.isSafeInteger(value)&&value>0;
const phases=new Set(['held','published','withdrawn','recovering','review','available','frozen']);
function indexed(data){
 if(!Array.isArray(data)||data.length===0)return;
 const m=new Map();
 for(const row of data){
  if(!row||typeof row!=='object'||Array.isArray(row)||
    !['personal','company'].includes(row.namespace)||!id(row.address)||!id(row.epoch)||
    !positive(row.sequence)||!phases.has(row.state)||!id(row.event)||
    (row.state==='available'?row.owner!==null:!id(row.owner))||
    (row.state==='published'?!id(row.publication):row.publication!==null))return;
  const key=row.namespace+'/'+row.address;
  if(m.has(key))return;
  m.set(key,row);
 }
 return m;
}
export function checkAddressRecovery(input){
 const blocked=reason=>({state:'HOLD',reason,activation:false});
 if(!input||input.version!==1||input.readerPaused!==true||input.writerPaused!==true||
    input.independentCustody!==true||input.mediaReconciled!==true||
    input.cachePurged!==true||input.retiredUrlsDenied!==true)return blocked('PREREQUISITES');
 const floor=indexed(input.independent),restored=indexed(input.restored);
 if(!floor||!restored||floor.size!==restored.size)return blocked('INVENTORY');
 for(const [key,left]of floor){
  const right=restored.get(key);
  if(!right)return blocked('MISSING');
  for(const field of ['epoch','sequence','event','state','owner','publication']){
   if(left[field]!==right[field])return blocked('MISMATCH');
  }
 }
 return {state:'READY_FOR_OPERATOR_REVIEW',compared:floor.size,activation:false};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let report;
 try{report=checkAddressRecovery(JSON.parse(readFileSync(0,'utf8')));}
 catch(error){
  if(!(error instanceof SyntaxError))throw error;
  report={state:'HOLD',reason:'FORMAT',activation:false};
 }
 process.stdout.write(JSON.stringify(report)+'\n');
 if(report.state!=='READY_FOR_OPERATOR_REVIEW')process.exitCode=2;
}
