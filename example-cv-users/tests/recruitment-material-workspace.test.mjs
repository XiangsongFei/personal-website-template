import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID as id} from 'node:crypto';
import {editorGateway} from '../lib/recruitment-review/workspace-gateway.mjs';
import {privateEditor} from '../lib/recruitment-review/workspace.node.mjs';
import {tasks} from '../lib/recruitment-prompts/instructions.mjs';

const owner=id(), org=id(), org2=id(), job=id(), card=id(), stages=[9,10,11];
const spec={roles:['analyst'],skills:['sql','python'],cities:[],type:[],years:1,skillMode:'any'};
function fixture(t,options={}){
  const dir=mkdtempSync(join(tmpdir(),'ecv-material-'));
  const calls=[];
  const adapter={
    kind:'simulated',
    async generate(ctx){
      calls.push(ctx);
      if(options.offline)throw Error('OFFLINE');
      const {task,source,contract,revision}=ctx;
      return {task,contract,revision,conflicts:[],review:[],
        facts:source.map(s=>({source:s.id,span:s.text,field:'OTHER',kind:'BACKGROUND'})),
        nodes:source.map((_,i)=>({op:'ATOM',args:[i],n:0})),roots:source.map((_,i)=>i),
        draft:source.map(s=>({sources:[options.invalid?'S999':s.id],text:s.text+(options.suffix??'')}))};
    },
    receipt:async key=>options.offline?null:{...key,state:'completed',final:true,amount:1,id:'sim-'+key.request}
  };
  const open=()=>privateEditor({file:join(dir,'synthetic.sqlite'),adapter,promptEdition:options.promptEdition,
    allocations:[org,org2].map(org=>({org,owner,cap:1000,requests:options.requests??100,hold:10})),batch:'local'});
  const env={ECV_REVIEW_SERVICE:open(),ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org+','+org2};
  const restart=()=>{env.ECV_REVIEW_SERVICE.close();env.ECV_REVIEW_SERVICE=open();};
  t.after(()=>{env.ECV_REVIEW_SERVICE.close();rmSync(dir,{recursive:true});});
  const lookup=async cmd=>{
    switch(cmd.op){
      case 'organizations':return [org,org2].map(org=>({org,revision:2,name:'Example QA',state:'approved',role:options.role??'owner'}));
      case 'jobs':return [{id:job,title:'Analyst',revision:options.changed?3:2,spec}];
      case 'inspect':return {items:options.revoked?[]:[{id:card,revision:3,contact:true,
        disclosure:{name:'Invisible',projects:'Created a program.',experience:'Edited a guide.'},facts:spec}]};
      default:throw Error('Unexpected business action');
    }
  };
  const act=(change={},actor=owner)=>editorGateway(env,actor,{op:'reviewMaterial',org,job,version:2,
    task:'JD_GENERATE',action:'load',request:id(),expected:0,language:'en',...change},stages,lookup);
  return {calls,act,restart,env};
}
for(const task of Object.keys(tasks)){
  test('private draft lifecycle / '+task,async t=>{
    const {act,calls,restart}=fixture(t);
    const base={task,...(['AUTHORIZED_PROFILE_SUMMARY','INTERVIEW_QUESTIONS','INVITATION_DRAFT'].includes(task)?{card,consent:3}:{}),
      ...(task==='AUTHORIZED_PROFILE_SUMMARY'?{job:undefined,version:undefined}:{})};
    const command={...base,request:id(),action:'generate'};
    const r=await act(command);assert.equal(r.status,200);
    const result=await r.json();
    assert.ok(result.suggestion);assert.equal(result.version,0);assert.equal(result.mode,'simulated');
    assert.equal((await act(command)).status,200);
    assert.equal(calls.length,1);assert.equal(calls[0].task,task);
    assert.doesNotMatch(JSON.stringify(calls[0]),/Invisible/u);
    assert.ok(!JSON.stringify(calls[0]).includes(owner));
    assert.equal((await (await act(base)).json()).version,0);
    const save={...base,action:'save',proposal:result.proposal,text:result.suggestion+'\n',request:id()};
    assert.equal((await (await act(save)).json()).version,1);
    assert.equal((await (await act(save)).json()).version,1);
    assert.equal((await act({...save,text:'Other'})).status,409);
    restart();
    assert.equal((await (await act(base)).json()).text,save.text);
    const adopt={...save,request:id(),action:'adopt',expected:1};
    assert.equal((await act(adopt)).status,422);
    const writes=await Promise.all([act({...adopt,confirmed:true}),act({...adopt,request:id(),confirmed:true})]);
    assert.deepEqual(writes.map(x=>x.status).sort(),[200,409]);
    assert.equal((await (await act(base)).json()).adopted,true);
    assert.equal((await (await act({...base,action:'undo',expected:2,confirmed:true})).json()).adopted,false);
    assert.equal((await (await act({...base,org:org2})).json()).version,0);
    assert.equal((await (await act(base,id())).json()).version,0);
  });
}
test('authority, denial and source updates',async t=>{
  const options={role:'hr'};
  const {act,env,calls}=fixture(t,options);
  const base={task:'INTERVIEW_QUESTIONS',card,consent:3,action:'generate'};
  assert.equal((await act(base)).status,200);
  options.revoked=true;
  assert.equal((await act(base)).status,403);
  options.changed=true;
  assert.equal((await act()).status,409);
  options.role='viewer';
  assert.equal((await act()).status,403);
  assert.equal((await act({actor:owner})).status,400);
  assert.equal((await act({org:id()})).status,404);
  env.ECV_REVIEW_MODE='';
  assert.equal((await act()).status,404);
  assert.equal(calls.length,1);
});
test('budget gates, no repeat on failure',async t=>{
  const options={requests:1,offline:true};
  const {act,calls,env,restart}=fixture(t,options);
  const req={request:id(),action:'generate'};
  assert.equal((await act(req)).status,504);
  assert.equal((await act(req)).status,503);
  assert.equal((await act({...req,request:id()})).status,429);
  assert.equal((await (await act()).json()).usage.outstanding,10);
  restart();options.offline=false;
  const closed=await env.ECV_REVIEW_SERVICE.reconcile({org,actor:owner,request:req.request});
  assert.equal(closed.amount,1);
  assert.equal((await (await act()).json()).usage.outstanding,0);
  assert.equal(calls.length,1);
});
test('missing source never creates a proposal',async t=>{
  const {act}=fixture(t,{invalid:true});
  assert.equal((await act({action:'generate'})).status,422);
  assert.equal((await (await act()).json()).version,0);
});

test('changed numeric wording requires correction before adoption',async t=>{
  const {act}=fixture(t);
  const answer=await (await act({action:'generate'})).json();
  const edit={proposal:answer.proposal,text:answer.suggestion+' 999'};
  const saved=await (await act({...edit,action:'save'})).json();
  assert.ok(saved.editIssues.includes('NUMBERS'));
  assert.equal((await act({...edit,action:'adopt',expected:1,confirmed:true})).status,422);
  assert.equal((await (await act()).json()).version,1);
});

test('correct references cannot validate an invented amount on the first proposal',async t=>{
  const options={suffix:' Plus a 8750 USD annual bonus.'};
  const {act,calls,restart}=fixture(t,options);
  const cmd={action:'generate',request:id()};
  assert.equal((await act(cmd)).status,422);
  restart();
  const next=await (await act()).json();
  assert.equal(next.version,0);assert.equal(next.proposal,undefined);
  assert.equal(next.usage.calls,1);
  assert.notEqual((await act(cmd)).status,200);
  assert.equal(calls.length,1);
  options.suffix='';
  assert.equal((await act({action:'generate'})).status,200);
});

test('role change during save suppresses the response and subsequent reads',async t=>{
 const options={role:'owner'};
 const {act,env}=fixture(t,options);
 const first=await (await act({action:'generate'})).json();
 const write={action:'save',text:first.suggestion,proposal:first.proposal};
 const service=env.ECV_REVIEW_SERVICE,prior=service.fetch;
 service.fetch=async(...args)=>{
  const r=await prior(...args);
  options.role='viewer';
  return r;
 };
 const res=await act(write);
 assert.equal(res.status,403);
 const body=await res.json();
 assert.equal(body.text,undefined);
 assert.equal((await act()).status,403);
});

test('additional job facts belong to one proposed revision, never the profile or formal job',async t=>{
 const {act,calls,restart}=fixture(t)
 const request=id(),brief='Keep two shifts optional. 额外轮班自愿参加。'
 const generated=await act({action:'generate',brief,request})
 assert.equal(generated.status,200)
 const value=await generated.json()
 assert.equal(value.brief,brief)
 assert.ok(value.source.some(x=>x.text.includes('自愿参加')))
 assert.equal((await act({action:'generate',request,brief:'Different source'})).status,409)
 const first=await act({action:'save',proposal:value.proposal,text:value.suggestion})
 assert.equal(first.status,200)
 restart()
 const retrieved=await (await act()).json()
 assert.equal(retrieved.brief,brief);assert.deepEqual(retrieved.source,value.source)
 assert.equal((await act({task:'AUTHORIZED_PROFILE_SUMMARY',job:undefined,version:undefined,card,consent:3,brief,action:'generate'})).status,400)
 assert.equal((await act({action:'adopt',expected:1,proposal:retrieved.proposal,text:retrieved.text,confirmed:true})).status,200)
 const latest=await(await act()).json()
 assert.deepEqual(latest.history.map(h=>h.version),[1])
 const old=latest.history[0]
 const saved=await act({action:'save',expected:latest.version,text:old.text,proposal:old.proposal})
 assert.equal(saved.status,200)
 assert.equal((await saved.json()).adopted,false)
 assert.equal(calls.length,1)
})

for(const [language,brief,benefit,neutral] of [
 ['zh','数据记录员。负责整理周报。','提供免费食宿。','整理归档。'],
 ['en','Data recorder. Compile reports.','Free accommodation provided.','Organise weekly reports.']
]){
 test('unsupported '+language+' perk stays private after restart; remove, save and retry',async t=>{
  const {act,restart,calls}=fixture(t)
  const generate=await act({language,action:'generate',brief})
  assert.equal(generate.status,200)
  const {proposal,suggestion}=await generate.json()
  const edit={language,proposal,text:suggestion+'\n'+benefit}
  assert.equal((await act({...edit,action:'save'})).status,200)
  restart()
  const loaded=await(await act({language})).json()
  assert.equal(loaded.text,edit.text)
  assert.equal((await act({...edit,action:'adopt',expected:1,confirmed:true})).status,422)
  assert.ok(loaded.editIssues.includes('CLAIM_CHANGED'))
  const after=await(await act({language})).json()
  assert.equal(after.version,1)
  assert.equal(after.adopted,false)
  edit.text=suggestion+'\n'+neutral
  const saved=await act({...edit,action:'save',expected:1})
  assert.equal(saved.status,200)
  assert.ok(!(await saved.json()).editIssues.includes('CLAIM_CHANGED'))
  const retried=await act({...edit,action:'adopt',expected:2,confirmed:true})
  assert.equal(retried.status,200)
  assert.equal((await retried.json()).adopted,true)
  assert.equal(calls.length,1)
 })
 test('explicit original '+language+' benefit survives neutral editing and adoption',async t=>{
  const {act}=fixture(t)
  const generate=await act({language,action:'generate',brief:brief+' '+benefit})
  assert.equal(generate.status,200)
  const {proposal,suggestion}=await generate.json()
  assert.ok(suggestion.includes(benefit))
  const edit={language,proposal,text:suggestion+'\n'+neutral}
  assert.equal((await act({...edit,action:'save'})).status,200)
  assert.equal((await act({...edit,action:'adopt',expected:1,confirmed:true})).status,200)
 })
 test('a valid source ID cannot support an invented '+language+' benefit',async t=>{
  const {act}=fixture(t,{suffix:'\n'+benefit})
  assert.equal((await act({language,action:'generate',brief})).status,422)
 })
}

for(const [before,after] of [
 ['Monthly CNY 3000','Daily USD 3000'],
 ['月薪人民币 3000 元','日薪人民币 3000 元'],
 ['每月补助 3000 元','每月补助 3000 美元'],
 ['Annual salary GBP 25000','Annual salary GBP 25000k'],
 ['THB 250 per hour','THB 250 per shift'],
 ['薪酬每周 700 元，差旅每日 100 元','薪酬每日 700 元，差旅每周 100 元'],
 ['Excel is not required','Excel is required'],
 ['Weekend shifts are optional','Weekend shifts are mandatory'],
 ['无需出差','必须出差'],
 ['候选人参与绘图','候选人主导绘图'],
 ['Role: Analyst','Role: Manager']
])test('a confirmed edit cannot promote a changed claim: '+after,async t=>{
 const {act,restart}=fixture(t)
 const res=await act({action:'generate',brief:before})
 assert.equal(res.status,200)
 const answer=await res.json()
 const text=answer.suggestion.replace(before,after)
 assert.notEqual(text,answer.suggestion)
 const edit={text,proposal:answer.proposal}
 const save=await act({...edit,action:'save'})
 assert.equal(save.status,200)
 restart()
 assert.equal((await act({...edit,action:'adopt',confirmed:true,expected:1})).status,422)
 const view=await(await act()).json()
 assert.equal(view.version,1);assert.equal(view.adopted,false)
 assert.ok(view.editIssues.includes('CLAIM_CHANGED'))
})

test('prompt trial is selected only by the host, with no change to source scope',async t=>{
 const rows=[];
 for(const promptEdition of [undefined,'trial-v3']){
  const {act,calls}=fixture(t,{promptEdition});
  const attack=await act({action:'generate',promptEdition:'trial-v3'});
  assert.equal(attack.status,400);
  assert.equal(calls.length,0);
  const response=await act({action:'generate'});
  assert.equal(response.status,200);
  assert.equal(calls.length,1);
  rows.push(calls[0]);
 }
 assert.equal(rows[0].prompt,'p1856/1');
 assert.equal(rows[1].prompt,'trial/3.0.1');
 assert.deepEqual(rows[0].source,rows[1].source);
});
