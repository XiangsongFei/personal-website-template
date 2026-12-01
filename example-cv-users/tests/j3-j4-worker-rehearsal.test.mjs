import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {acceptanceRouteLimit,createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {prepareIntroduction} from '../lib/editor/introduction-dto.ts';
import {resumeTextPath,textCommand,textCommandDigest,textSections} from '../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../lib/editor/saved-preview.ts';
import {TEST_ORIGIN,TEST_PASSWORD} from './auth-fixture.mjs';
import {introductionRuntime} from './fixtures/introduction-rpc.mjs';
import {request} from './helpers.mjs';
import {runtime} from './runtime.mjs';

const introduction='/api/sites/introduction';
const cookie=connection=>[...connection.jar].map(pair=>pair.join('=')).join('; ');

for(const profile of ['J3','J4'])test(profile+' Worker replay meters both preview rounds, write attempts and original-key denial',async t=>{
  const used=createAcceptanceMeter(profile);
  const directory=process.env[profile+'_REHEARSAL_DIST']??'dist';
  const files=profile==='J4';
  const section=files?'projects':'profile';
  let hits;
  let nativeCalls=[];
  const measure=async(name,action)=>{
    const counts={worker:1};
    const add=counter=>{counts[counter]=(counts[counter]??0)+1;};
    hits=add;
    nativeCalls=[];
    try{
      const result=await action();
      const max=acceptanceRouteLimit(name);
      if(max.workerWrites)add('workerWrites');
      if(max.logins)add('logins');
      if(max.keyReads)add('keyReads');
      if(nativeCalls.some(key=>key==='save_resume_text'||key==='save_text_draft'))add('nativeWrites');
      for(const [counter,count] of Object.entries(counts))
        assert.ok(count<=(max[counter]??0),name+' '+counter+' '+count+' exceeds '+max[counter]);
      used.take(counts);
      return result;
    }finally{hits=undefined;}
  };
  const fixture=await introductionRuntime({
    receiptRecovery:true,combinedText:true,batchedPreview:files,
    onRpc:name=>nativeCalls.push(name),
    makeRuntime(options){
      const serviceBindings=Object.fromEntries(Object.entries(options.serviceBindings).map(([key,handler])=>
        [key,async req=>{hits('binding');hits('rpc');return handler(req);}]));
      return runtime({...options,serviceBindings,outboundService:req=>{
        assert.equal(new URL(req.url).origin,'https://users.auth.example.invalid');
        hits('auth');
        return options.outboundService(req);
      }},directory);
    },
  });
  t.after(()=>fixture.mf.dispose());
  async function owner(name){
    const connection={mf:fixture.mf,jar:new Map()};
    const login=await measure('session',()=>request(connection,'login',{
      email:'user-'+name+'@example.invalid',password:TEST_PASSWORD,
    }));
    assert.equal(login.status,200);
    const response=await measure('dashboard',()=>connection.mf.dispatchFetch(TEST_ORIGIN+'/dashboard/editor',{
      method:'HEAD',headers:{Cookie:cookie(connection)},
    }));
    assert.equal(response.status,200);
    const scope=response.headers.get('x-workspace-draft-scope');
    assert.match(scope,/^[a-f0-9]{64}$/);
    return {connection,scope};
  }
  async function api(route,owner,path,{body,method=body?'POST':'GET',scope=owner.scope}={}){
    return measure(route,async()=>{
      const response=await fixture.mf.dispatchFetch(TEST_ORIGIN+path,{method,
        headers:{Cookie:cookie(owner.connection),'X-Workspace-Draft-Scope':scope,
          ...(body?{Origin:TEST_ORIGIN,'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})});
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      const text=await response.text();
      return {status:response.status,value:text?JSON.parse(text):null};
    });
  }
  const alice=await owner('a');
  const bob=await owner('b');
  const previewRoute=files?'batchedSavedPreview':'savedPreview';
  const preview=async actor=>{
    const result=await api(previewRoute,actor,savedPreviewPath);
    assert.equal(result.status,200);
    assert.equal(nativeCalls.length,files?2:24);
    assert.deepEqual(result.value.snapshot.sections.map(row=>row.section),textSections);
    return result.value.snapshot;
  };
  assert.equal((await preview(bob)).siteId,fixture.siteIds[1]);
  const before=await api('textRead',alice,resumeTextPath+'/'+section);
  assert.equal(before.status,200);
  const {siteId,content}=before.value;
  if(files)content.entries=[{id:randomUUID(),position:0,translations:{
    zh:{title:'联合验收项目'},en:{title:'Joint acceptance project'},
  },methods:{zh:[],en:[]}}];
  else {
    content.translations.zh.name='联合验收甲';
    content.translations.en.name='Joint acceptance Alice';
  }
  const command=textCommand({siteId,section,requestId:randomUUID(),expectedRevision:0,content});
  const {content:payload,...meta}=command;
  const body={...meta,digest:await textCommandDigest(command)};
  fixture.textFixture.controls.lost=true;
  const unknown=await api('textSave',alice,resumeTextPath+'/save',{body:command});
  assert.equal(unknown.value.code,'COMMIT_UNKNOWN');
  const writesAtUnknown=fixture.textFixture.writes;
  const receipt=await api('originalTextRead',alice,resumeTextPath+'/operation',{body});
  assert.equal(receipt.status,200);
  assert.deepEqual(receipt.value.snapshot.content,payload);
  assert.equal(fixture.textFixture.writes,writesAtUnknown);
  assert.equal((await api('textSave',alice,resumeTextPath+'/save',{body:command})).status,200);
  assert.equal((await api('textSave',alice,resumeTextPath+'/save',{body:{...command,requestId:randomUUID()}})).status,409);
  assert.equal((await api('originalTextRead',bob,resumeTextPath+'/operation',{body})).status,403);
  assert.equal(fixture.textFixture.writes,1);
  if(!files){
    const beforeIntro=await api('textRead',alice,introduction);
    assert.equal(beforeIntro.status,200);
    const attempt=prepareIntroduction(beforeIntro.value,{zh:'双语介绍',en:'Bilingual introduction'},randomUUID());
    assert.equal((await api('introductionSave',alice,introduction,{body:attempt.body})).status,200);
  }
  const saved=await preview(alice);
  assert.equal(saved.siteId,siteId);
  assert.deepEqual(saved.sections.find(row=>row.section===section).content,payload);
  assert.equal((await api('previewQualification',bob,savedPreviewPath,{method:'HEAD',scope:alice.scope})).status,409);
  fixture.controls.denied.add(fixture.auth.ids.A);
  used.freeze();
  assert.equal((await api('closedRequest',alice,savedPreviewPath,{method:'HEAD'})).status,403);
  assert.equal(fixture.textFixture.writes,1);
  assert.equal(used.snapshot().normal.logins,2);
  assert.equal(used.snapshot().normal.keyReads,2);
  assert.equal(used.snapshot().normal.workerWrites,files?3:4);
  assert.equal(used.snapshot().normal.nativeWrites,files?3:4);
  t.diagnostic(JSON.stringify(used.snapshot()));
});
