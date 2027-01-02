import test from 'node:test';
import assert from 'node:assert/strict';
import {auditText,auditPdf} from '../scripts/pdf/text-audit.mjs';

test('CJK compatibility forms are differences even if normalization matches',()=>{
 const result=auditText('神','\ufa19');
 assert.equal(result.ordered,false);
 assert.equal(result.nfkc,true);
 assert.equal(result.first.expected,'U+795E');
 assert.equal(auditText('神','\uf9d9').nfkc,false);
 assert.equal(auditText('慄','\uf9d9').nfkc,true);
});
test('distinguishes whitespace layout, character order and truncation',()=>{
 assert.equal(auditText('简历','简\n历').raw,false);
 assert.equal(auditText('简历','简\n历').ordered,true);
 assert.equal(auditText('简历','历简').ordered,false);
 assert.deepEqual(auditText('𠀀简历','𠀀简').first,{index:2,expected:'U+5386',received:null});
});
test('requires synthetic reference with actual content',async()=>{
 await assert.rejects(auditPdf({pages:['a']},[]),/SYNTHETIC/);
 await assert.rejects(auditPdf({fixture:'ecv-print-synthetic-v1',pages:[]},[]),/SYNTHETIC/);
});
test('does not normalize a decomposed accent into an ordered pass',()=>{
 const result=auditText('Résumé','Re\u0301sume\u0301');
 assert.equal(result.nfc,true);
 assert.equal(result.ordered,false);
 assert.deepEqual(result.first,{index:1,expected:'U+00E9',received:'U+0065'});
});

import {searchTrace} from '../scripts/pdf/keyword.mjs';
test('synthetic keywords distinguish run breaks, inserted whitespace and mapping changes',()=>{
 for(const [runs,signal] of [
  [['工作经历'],'exact'],[['工作','经历'],'split-run'],[['工作 经历'],'spacing'],
  [['工作经验'],'different'],[['工作经历工作经历'],'different']
 ])assert.equal(searchTrace('工作经历',runs)[0].signal,signal);
 assert.equal(searchTrace('Résumé',['Re\u0301sume\u0301'])[0].signal,'mapping');
 assert.deepEqual(searchTrace('a private term',['a private term']),[]);
});
