import test from 'node:test';
import assert from 'node:assert/strict';
import {contrast,question} from '../../lib/matching/job-contrast.ts';
import {comparisonInput} from '../../lib/matching/job-text.ts';
import {prepNotes,privateReview} from '../../lib/matching/private-review.ts';
const compare=(...jobs)=>contrast(jobs.map(comparisonInput),'zh');
const check=(text,skills)=>prepNotes(privateReview([text],{skills},['skills'],true,'zh')[0]);
test('preserve matched, waived and preferred rather than ranking applicants',()=>{
 const [g]=compare('SQL 必须。SQL 必须。','SQL 不要求。','SQL 优先。');
 assert.equal(g.common,false);assert.deepEqual(g.mentions.map(x=>[x.job,x.kind]),[[1,'required'],[2,'waived'],[3,'preferred']]);
 assert.equal(compare('SQL 必须。').length,0);
});
test('operand order may differ but OR stays distinct from a single term',()=>{
 const groups=compare('SQL 或 Python 必须。SQL 优先。','Python or SQL required.');
 assert.equal(groups.length,2);
 assert.equal(groups[0].common,true);
 assert.equal(groups[1].common,false);
 assert.equal(groups[0].mentions[1].quote,'Python or SQL required');
});
test('no lower bound invented for a blank sibling, conditional or nested group',()=>{
 assert.equal(contrast([comparisonInput('SQL 必须'),{lines:[]}],'zh')[0].common,false);
 assert.deepEqual(compare('SQL AND (Python OR Go)','unless Python is required'),[]);
});
test('parenthesis assistance remains a question in both languages',()=>{
 assert.match(question('SQL AND (Python OR Go)','zh'),/SQL.*Python.*Go.*？未计入匹配/);
 assert.match(question('SQL 且 (Python 或 Go)','en'),/SQL.*Python.*Go.*\? Excluded/);
});
for(const s of ['SQL AND (SQL OR Go)','NOT SQL AND (Python OR Go)','R AND (Python OR Go)','SQL AND (Python OR Go) preferred','SQL AND (Python OR (Excel AND Go))','SQL AND (Python OR Go) OR Java']){
 test('keep manual: '+s,()=>assert.equal(question(s,'zh'),''));
}
test('exact references, pending requirements, optional and waived stay separate',()=>{
 const result=check('Java 不要求。SQL 或 Python 必须。Excel 优先。Go 可选。React 必须。','Java, SQL, Go');
 assert.deepEqual(result,{keywords:['SQL','Go'],needed:['React 必须'],plus:['Excel 优先']});
});
test('an unmet alternative stays one evidence question, not two deficits',()=>{
 assert.deepEqual(check('SQL 或 Python 必须。','Excel').needed,['SQL 或 Python 必须']);
});
test('only selected rows with direct matches supply keywords',()=>{
 const d=check('Python 必须。SQL 必须。Excel 优先。SQL AND (Python OR Go)。','尚未掌握的技能：\nPython\nSQL\n已掌握技能：\nExcel');
 assert.deepEqual(d,{keywords:['Excel'],needed:['Python 必须','SQL 必须'],plus:[]});
});
test('keep two plans independent, even when a single source is selected',()=>{
 const results=privateReview(['Excel preferred.','Python required.',''],{skills:'Excel',get education(){throw Error('ignored')}},['skills'],true,'en').map(prepNotes);
 assert.deepEqual(results,[{keywords:['Excel'],needed:[],plus:[]},{keywords:[],needed:['Python required'],plus:[]},{keywords:[],needed:[],plus:[]}]);
});

test('no reading prompt for a negative heading',()=>{
 const q='SQL AND (Python OR Go)';
 assert.equal(question(q,'zh','以下技术不要求：\n'+q),'');
});
