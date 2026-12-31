import {test} from 'node:test';
import assert from 'node:assert/strict';
import {professionalRequest} from '../lib/recruitment-prompts/professional.mjs';
import {request,tasks} from '../lib/recruitment-prompts/instructions.mjs';
for(const task of Object.keys(tasks))test('professional instruction · '+task,()=>{
 const profile={scope:'profile',text:'Designed a synthetic prototype.',authorized:true};
 const rows=task==='AUTHORIZED_PROFILE_SUMMARY'?[profile]:[{scope:'job',text:'Planner. AutoCAD is preferred.'}];
 const next=professionalRequest(task,'en','r',rows),before=request(task,'en','r',rows);
 assert.deepEqual(before.source,next.source);assert.equal(next.prompt,'p1856/1');
 assert.ok(next.instructions.startsWith(before.instructions));assert.match(next.instructions,/TITLE\/BACKGROUND/);
 assert.match(next.instructions,/never wrap them in another NOT/);
 assert.throws(()=>professionalRequest(task,'en','r',[{...profile,authorized:false}]),/CONSENT/);
});
