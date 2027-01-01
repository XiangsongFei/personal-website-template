import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCopy,compareReader,template} from '../scripts/pdf/reader-report.mjs';

const input={fixture:'ecv-print-synthetic-v1',variant:'control',pages:['个人简历 工作经历','个 人 简 历']};
const bytes=Uint8Array.of(1,2,3);
const audit={ok:true,pages:[{page:1,keywords:[{term:'个人简历',signal:'split-run'}]},{page:2}]};
const observe=()=>template(input,bytes);
function complete(){
 const o=observe();
 Object.assign(o,{reader:'Preview',systemVersion:'16.0',readerVersion:'11.2',paper:'A4'});
 for(const row of o.rows)Object.assign(row,{copied:row.term,typedHits:row.wanted,pastedHits:row.wanted});
 return o;
}
test('a clean text layer cannot certify an unobserved reader',()=>{
 const record=observe();
 const result=compareReader(input,bytes,audit,record);
 assert.equal(result.status,'PARTIAL');
 assert.equal(result.rows[0].wanted,2);
 assert.equal(result.rows[0].status,'NOT RUN');
 assert.deepEqual(result.rows[0].signals,[{page:1,signal:'split-run'}]);
});
test('typed and pasted counts can fail independently of the ordered-text gate',()=>{
 const record=complete();
 const run=(a=audit)=>compareReader(input,bytes,a,record).status;
 assert.equal(run(),'PASS');
 assert.equal(run({...audit,ok:false}),'FAIL');
 record.rows[0].pastedHits=1;
 assert.equal(run(),'FAIL');
 record.rows[0].pastedHits=2;
 record.rows[0].typedHits=0;
 assert.equal(run(),'FAIL');
 record.rows[0].typedHits=null;
 assert.equal(run(),'PARTIAL');
});
test('preserve scalar differences, including whitespace and composed text',()=>{
 assert.equal(compareCopy('个人简历','个人 简历').label,'spacing');
 assert.equal(compareCopy('个人简历','个人\u200b简历').label,'invisible');
 assert.equal(compareCopy('Résumé','Re\u0301sume\u0301').label,'canonical');
 assert.equal(compareCopy('工作经历','𠀀作经历').received,'U+20000');
 assert.equal(compareCopy('工作经历','工作经').received,null);
 assert.equal(compareCopy('工作经历','工作经历。').index,4);
});
test('only synthetic rows bound to the same fixture and PDF are accepted',()=>{
 assert.throws(()=>template({...input,fixture:'other'},bytes));
 assert.throws(()=>compareReader(input,bytes.slice(1),audit,complete()));
 assert.throws(()=>compareReader({...input,pages:['工作经历']},bytes,audit,complete()));
 const record=complete();
 record.rows[0].copied='DO-NOT-ECHO';
 const report=compareReader(input,bytes,audit,record);
 assert.equal(report.status,'FAIL');
 assert.ok(!JSON.stringify(report).includes('DO-NOT-ECHO'));
 record.rows[0].wanted=0;
 assert.throws(()=>compareReader(input,bytes,audit,record));
});
