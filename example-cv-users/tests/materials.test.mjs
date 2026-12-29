import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fixtures,authority} from '../examples/review/inputs.mjs';
import {draftService} from '../lib/recruitment-review/drafts.node.mjs';
import {contract} from '../lib/recruitment-prompts/instructions.mjs';
import {replayAdapter,confirmBaseline} from '../lib/recruitment-review/baseline.mjs';
for(const item of fixtures)test('authorized draft lifecycle '+item.job,t=>{
 const root=mkdtempSync(join(tmpdir(),'ecv-material-')),file=join(root,'draft.sqlite');
 let current=structuredClone(item),member=authority.membership();
 const auth={membership:()=>member,resolve:(org,job)=>org===current.org&&job===current.job?current:null};
 const {job,revision,task}=item,confirmed=item.conditions.map(()=>true);
 const {context,evidence}=confirmBaseline(auth,job,revision,confirmed);
 const text=item.reviewedRenderings[0].text;
 const raw={contract,task,revision,facts:evidence.facts,nodes:evidence.nodes,roots:evidence.roots,conflicts:evidence.conflicts.map(sources=>({sources,reason:'check'})),draft:[{text:'Original suggestion',sources:context.source.map(x=>x.id)}],review:[]};
 const adapter=replayAdapter([{task,model:'local',source:context.source,schema:contract,http:200,status:'recorded',result:raw}]);
 const open=()=>draftService(file,auth,adapter);
 let a=open();const b=open();
 t.after(()=>{a.close();b.close();rmSync(root,{recursive:true});});
 const cmd={job,revision,confirmed,model:'local',text,request:'first',expected:0,manual:true,confirmSave:true};
 assert.equal(a.read(cmd).version,0);
 for(const k of ['manual','confirmSave','confirmed'])assert.throws(()=>a.save({...cmd,[k]:false}),/CONFIRM/);
 assert.throws(()=>a.save({...cmd,text:text+' Extra promise.'}),/HOLD/);
 assert.equal(a.save(cmd).version,1);
 assert.equal(b.save(cmd).replay,true);
 assert.throws(()=>b.save({...cmd,text:'new'}),/REQUEST_CONFLICT/);
 assert.throws(()=>b.save({...cmd,request:'parallel'}),/STALE/);
 a.close();a=open();assert.deepEqual(a.read(cmd),{version:1,text});
 member={...member,actor:'other'};assert.equal(a.read(cmd).version,0);
 member={...member,active:false};assert.throws(()=>a.read(cmd),/DENIED/);
 member=authority.membership();current={...current,revision:'next'};assert.throws(()=>a.read(cmd),/STALE/);
 if(item.consent){current={...item,consent:null};assert.throws(()=>a.read(cmd),/WITHDRAWN/);}
 const audit=new DatabaseSync(file,{readOnly:true});
 try{
  const row=audit.prepare('SELECT * FROM hiring_materials').get();
  assert.equal(JSON.parse(row.suggestion).draft[0].text,'Original suggestion');
  assert.equal(row.edited,text);assert.equal(row.private_draft,text);
  assert.deepEqual(JSON.parse(row.source),item);
 }finally{audit.close();}
});
