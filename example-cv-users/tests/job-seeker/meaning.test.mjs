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

test('each explicitly qualified clause owns its alternatives, even with equal modality',async()=>{
 for(const job of ['Python or SQL required, React required','必须掌握 Python 或 SQL，React 必须','React required, Python or SQL required']){
   const {lines}=parseJob(job);
   assert.deepEqual(lines.map(v=>v.values.length).sort(),[1,2]);
   const [rows]=await compareJobs({action:'compare-my-selected-jobs',preferences:[],authorizedFields:['skills'],jobs:[jobSpec(lines,'en')]},card);
   assert.deepEqual(rows.map(r=>r.status).sort(),['confirmed','verify']);
 }
});
test('without a supervisor is not a waiver of the skill',()=>{
 const row=parseJob('Ability to write SQL without supervision is required').lines[0];
 assert.equal(row.strength,'required');
 assert.equal(parseJob('Without SQL the role is difficult.').lines.length,0);
});
test('only required minimum years can conflict',async()=>{
 for(const kind of ['optional','preferred','required','']){
   const a=parseJob('SQL required. 5 years experience '+kind+'.');
   const [rows]=await compareJobs({action:'compare-my-selected-jobs',preferences:[],authorizedFields:['years'],jobs:[jobSpec(a.lines,'en')]},card);
   assert.equal(rows[1].status,kind==='required'?'conflict':'verify');
 }
});

test('cross-dimension OR and unknown alternatives must not become simultaneous requirements',()=>{
 for(const s of ['SQL or 5 years experience required','3 年经验或 Python 必须','SQL or equivalent experience required','Python or SQL or Rust or Perl required','Python or a degree required','上海或全职']){
   assert.deepEqual(parseJob(s),{lines:[],unparsed:[s]},s);
 }
});
test('only comparable overall years become thresholds, subject-specific years always need review',()=>{
 for(const s of ['5 years of SQL experience required','5 年 SQL 经验','One year of SQL experience','SQL requires 12 months of experience','3 years React experience or 4 years SQL experience','SQL 35 years experience required']){
   assert.deepEqual(parseJob(s),{lines:[],unparsed:[s]},s);
 }
 assert.deepEqual(parseJob('At least 4 years of relevant experience required').lines[0].values,[4]);
});
test('a compound title does not turn a generic role into an alternative',async()=>{
 for(const title of ['Frontend Engineer required','Back-end engineer','前端工程师','后端工程师']){
   const parsed=parseJob(title);
   assert.equal(parsed.lines.length,1);
   assert.equal(parsed.lines[0].values.length,1);
   assert.notEqual(parsed.lines[0].values[0],'engineer');
   const [rows]=await compareJobs({action:'compare-my-selected-jobs',preferences:[],authorizedFields:['roles'],jobs:[jobSpec(parsed.lines,'en')]},
    ()=>({current:{...card().current,roles:['engineer']}}));
   assert.equal(rows[0].status,'verify');
 }
 assert.deepEqual(parseJob('Frontend or Backend Engineer').lines[0].values,['frontend','backend']);
});
test('negative roles, locations and employment types are never offered positively',()=>{
 for(const text of ['非全职','不接受兼职','不提供实习','不要在北京工作','仅限上海，不考虑北京','No part-time jobs','Not in London','non-contract','No remote work in Singapore']){
   const result=parseJob(text);
   assert.deepEqual(result.lines,[],text);
   assert.deepEqual(result.unparsed,[text]);
 }
 assert.deepEqual(parseJob('上海或北京').lines[0].values,['shanghai','beijing']);
 assert.deepEqual(parseJob('Full-time').lines[0].values,['full']);
});
test('compound separators cannot transfer a waiver or preference across subjects',()=>{
 for(const [text,second] of [['Python required, but SQL not required','waived'],['Python 必须，但是 SQL 不要求','waived'],['Python required, and SQL optional','optional']]){
   const {lines}=parseJob(text);
   assert.deepEqual(lines.map(r=>r.strength),['required',second]);
 }
});
test('unsupported comparison operators and durations stay manual',()=>{
 for(const text of ['Over 5 years experience','More than 5 years experience required','超过 5 年经验','>5 years experience','5 years experience or less','5 years experience preferred, more than 6 months in operations']){
   assert.deepEqual(parseJob(text),{lines:[],unparsed:[text]});
 }
});
test('unrecognized portions of a qualification remain visible alongside known skills',()=>{
 for(const text of ['SQL and AWS required','SQL and a bachelor’s degree required','SQL、Oracle 必需','SQL 与云服务资质均为必需']){
   const r=parseJob(text);
   assert.deepEqual(r.unparsed,[text]);
   assert.deepEqual(r.lines[0].values,['sql']);
 }
});
test('enumerated one-of conditions always keep the single shared group',async()=>{
 for(const text of ['SQL、Python 任一必需','SQL、Python 任选其一','SQL、Python 任选一项','SQL、Python 二选一','至少一项 SQL、Python','One of SQL, Python required']){
   const parsed=parseJob(text);
   assert.deepEqual(parsed.lines.map(v=>v.values),[['sql','python']],text);
   const [rows]=await compareJobs({action:'compare-my-selected-jobs',preferences:[],authorizedFields:['skills'],jobs:[jobSpec(parsed.lines,'zh')]},card);
   assert.deepEqual(rows.map(v=>v.status),['confirmed']);
 }
 for(const text of ['SQL、Python、Go 任选两项','SQL、Python、Go 至少一项但要求两项','SQL、未知工具 任一必需']){
   assert.deepEqual(parseJob(text),{lines:[],unparsed:[text]});
 }
});
test('independently qualified conjuncts across languages never share a modality',()=>{
 for(const link of ['且','以及','与','并且','和','及','、','但','同时','，且',' and ',' but ', ', and ']){
   assert.deepEqual(parseJob('Python 必须'+link+'SQL 不要求').lines.map(l=>l.strength),['required','waived'],link);
 }
});
test('subjectless qualification notes belong to their field, conflicting modifiers need review',()=>{
 for(const note of ['(not required)','（不要求）','(not mandatory)','（无需）']){
   const r=parseJob('Python '+note);
   assert.deepEqual(r.lines.map(l=>[l.values,l.strength,l.quote]),[[['python'],'waived','Python '+note]]);
 }
 for(const s of ['SQL required (optional)','Python required SQL not required','Required Python / SQL optional']){
   assert.deepEqual(parseJob(s),{lines:[],unparsed:[s]});
 }
});
test('explicit minimum phrases use the same required threshold',async()=>{
 for(const title of ['Minimum of 5 years experience','Minimum 5 years experience','At least 5 years experience','至少 5 年经验']){
   const r=jobSpec(parseJob('SQL required. '+title).lines,'en');
   const [rows]=await compareJobs({action:'compare-my-selected-jobs',authorizedFields:['years'],preferences:[],jobs:[r]},card);
   assert.equal(rows[1].status,'conflict',title);
 }
});
test('mixed mandatory and alternative skills never become one unconditional choice',()=>{
 for(const join of ['且','和','与','并且','以及','同时','及',' and ',' but ',' & ',' + ',' / ','、']){
   for(const text of ['SQL 或 Python'+join+'Go 必需','SQL'+join+'Python or Go required']){
     assert.deepEqual(parseJob(text),{lines:[],unparsed:[text]},text);
   }
 }
});
