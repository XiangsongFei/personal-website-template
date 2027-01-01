import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseJob,jobSpec} from '../../lib/matching/job-text.ts';
import {compareJobs} from '../../lib/matching/self-compare.mjs';
import {card} from './demo.mjs';

test('distinct strengths, no assumed requirement from duties or double negation',()=>{
 const a=parseJob('负责每天用 Excel 汇报。Python 必须，SQL 可选；React 优先。Java 不要求。并非不需要 TypeScript。');
 assert.deepEqual(a.lines.map(v=>v.strength),['required','optional','preferred','waived']);
 assert.equal(a.unparsed.length,2);
});
test('adjacent English clauses and conjunctions preserve scope',()=>{
 const a=parseJob('Python required and SQL optional. Excel preferred. React is not a required skill. Java or Go required.');
 assert.deepEqual(a.lines.map(v=>[v.values,v.strength]),[[['python'],'required'],[['sql'],'optional'],[['excel'],'preferred'],[['react'],'waived'],[['java','go'],'required']]);
});
test('unqualified skills, ambiguous logic, locations and uncited experience',()=>{
 const a=parseJob('C++。SQL AND (Python OR Go)。上海。至少 3 年经验。');
 assert.deepEqual(a.lines.map(l=>l.strength),['unknown','offered','required']);
 assert.equal(a.unparsed.length,1);
 assert.equal(jobSpec(a.lines,'zh').conditions[0].kind,'unknown');
});
test('ten pasted jobs with 30 independent conditions, refuse overflow before reading',async()=>{
 const text='Excel required.\n'.repeat(30);
 const job=jobSpec(parseJob(text).lines,'en');
 const payload={action:'compare-my-selected-jobs',preferences:[],authorizedFields:['skills'],jobs:Array(10).fill(job)};
 let reads=0;
 const read=()=>{reads++;return card();};
 assert.equal((await compareJobs(payload,read)).flat().length,300);
 payload.jobs.push(job);await assert.rejects(compareJobs(payload,read));
 assert.throws(()=>parseJob(text+'SQL required.'),/LIMIT/);
 assert.equal(reads,1);
});

test('experience ranges and upper limits are never reinterpreted as minimum years',()=>{
 for(const quote of ['3-5 years experience required','3–5 years experience','3 to 5 years experience','3 至 5 年经验','3~5 年相关经验','up to 5 years experience','不超过5年经验','1.5 years experience','至少 3-5 年经验']){
   const result=parseJob(quote);
   assert.deepEqual(result.lines,[],quote);
   assert.deepEqual(result.unparsed,[quote]);
 }
 assert.deepEqual(parseJob('3+ years experience required').lines[0].values,[3]);
});
test('a parenthetical waiver never reverses the main clause',()=>{
 for(const text of ['Python required (SQL not required)','Python 必须（不要求 SQL）','Python required (no degree required)']){
   const {lines}=parseJob(text);
   assert.equal(lines[0].strength,'required');
   assert.deepEqual(lines[0].values,['python']);
   if(text.includes('SQL'))assert.deepEqual(lines.map(s=>s.strength),['required','waived']);
 }
 assert.equal(parseJob('Python required (SQL or Excel optional)').lines[0].strength,'required');
 assert.equal(parseJob('Python and (SQL or Excel) required').lines.length,0);
});
