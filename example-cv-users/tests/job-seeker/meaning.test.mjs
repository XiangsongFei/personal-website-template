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
