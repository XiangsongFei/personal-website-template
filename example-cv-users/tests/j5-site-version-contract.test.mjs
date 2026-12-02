import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {exampleDraft} from '../lib/publication/model.ts';
import {captureJ5SiteVersion,j5DraftBasis,planJ5PrivateRestore} from '../scripts/j5/site-version-contract.mjs';
import {reconcileJ5PrivateRestore,restoreJ5PrivateDraft} from '../scripts/j5/restore-transaction.mjs';

function fixture(){
  const saved=exampleDraft(1);
  const {siteId}=saved;
  const file=slot=>({siteId,slot,assetId:randomUUID(),nativeVersion:randomUUID(),size:123,sha256:'f'.repeat(64)});
  const project={id:randomUUID(),position:0,translations:{zh:{title:'项目'},en:{title:'Project'}},methods:{zh:[],en:[]}};
  saved.sections.find(row=>row.section==='projects').content.entries.push(project);
  return {
    id:randomUUID(),name:'  Retained version  ',saved,methodPairs:{siteId,revision:0,entries:[]},
    files:{siteId,revision:3,references:[file('pdf-en'),file('project:'+project.id),file('avatar'),file('pdf-zh')]},
  };
}

test('J5 named version preserves all ten text revisions and independently pins the four file slots',()=>{
  const input=fixture();
  const version=captureJ5SiteVersion(input);
  assert.equal(version.name,'Retained version');
  assert.equal(Object.keys(j5DraftBasis(version).sections).length+1,10);
  assert.deepEqual(version.files.references.map(row=>row.slot),
    ['avatar','pdf-en','pdf-zh',input.files.references[1].slot]);
  assert.deepEqual(new Set(version.files.references.map(row=>row.nativeVersion)),
    new Set(input.files.references.map(row=>row.nativeVersion)));
  input.saved.introduction.record.translations.zh='changed';
  input.files.references[0].sha256='0'.repeat(64);
  assert.notEqual(version.text.introduction.record.translations.zh,'changed');
  assert.ok(version.files.references.every(row=>row.sha256==='f'.repeat(64)));
});

test('J5 version capture rejects incomplete text, duplicate references, and foreign files or project bindings',()=>{
  const input=fixture();
  const withFiles=references=>({...input,files:{...input.files,references}});
  const [file]=input.files.references;
  assert.throws(()=>captureJ5SiteVersion(withFiles([file,file])),/J5_DUPLICATE_FILE_SLOT/);
  assert.throws(()=>captureJ5SiteVersion(withFiles([{...file,size:Number.MAX_SAFE_INTEGER}])),/J5_FILE_SIZE/);
  assert.throws(()=>captureJ5SiteVersion(withFiles([{...file,siteId:randomUUID()}])),/J5_FILE_SITE/);
  assert.throws(()=>captureJ5SiteVersion(withFiles([{...file,slot:'project:'+randomUUID()}])),/J5_FILE_SLOT/);
  assert.throws(()=>captureJ5SiteVersion({...input,saved:{...input.saved,sections:input.saved.sections.slice(1)}}),/J5_TEXT_SNAPSHOT/);
});

test('J5 legacy sites without method-pair or appearance rows capture and restore the empty defaults',async()=>{
  const input=fixture();
  const legacy=captureJ5SiteVersion({...input,appearance:null,methodPairs:undefined});
  assert.deepEqual(legacy.methodPairs,{revision:0,entries:[]});
  assert.deepEqual(captureJ5SiteVersion({...input,methodPairs:null}),legacy);
  const plan=await planJ5PrivateRestore({siteId:legacy.siteId,requestId:randomUUID(),target:legacy,current:legacy,
    expected:j5DraftBasis(legacy),isVersionReadable:()=>true});
  assert.equal(legacy.appearance.revision,0);
  assert.deepEqual(plan.content.methodPairs,[]);
  assert.throws(()=>captureJ5SiteVersion({...input,methodPairs:{...input.methodPairs,siteId:randomUUID()}}),/J5_PAIR_SITE/);
  assert.throws(()=>captureJ5SiteVersion({...input,methodPairs:{siteId:legacy.siteId,revision:1}}),/J5_PAIR_ENTRIES/);
});

test('J5 restore plans only a private draft and checks every independent CAS coordinate and pinned version',async()=>{
  const input=fixture();
  const target=captureJ5SiteVersion(input);
  const current=captureJ5SiteVersion({...input,id:randomUUID(),files:{...input.files,revision:4}});
  const command={siteId:target.siteId,requestId:randomUUID(),target,current,expected:j5DraftBasis(current),
    isVersionReadable:ref=>target.files.references.some(row=>row.nativeVersion===ref.nativeVersion)};
  const plan=await planJ5PrivateRestore(command);
  assert.equal(plan.destination,'private-draft');
  assert.deepEqual(Object.keys(plan).sort(),['siteId','requestId','sourceVersionId','destination','expected','content','auditAction'].sort());
  assert.deepEqual(plan.content.files,target.files.references);
  for(const field of ['introduction','appearance','methodPairs','files'])
    await assert.rejects(planJ5PrivateRestore({...command,expected:{...command.expected,[field]:99}}),/J5_RESTORE_STALE_DRAFT/);
  await assert.rejects(planJ5PrivateRestore({...command,expected:{
    ...command.expected,sections:{...command.expected.sections,projects:99},
  }}),/J5_RESTORE_STALE_DRAFT/);
  await assert.rejects(planJ5PrivateRestore({...command,siteId:randomUUID()}),/J5_RESTORE_SITE/);
  await assert.rejects(planJ5PrivateRestore({...command,isVersionReadable:()=>false}),/J5_RESTORE_UNAVAILABLE_VERSION/);
});

function transactions(){
  const historical=fixture();
  const target=captureJ5SiteVersion(historical);
  const now=structuredClone(historical);
  now.id=randomUUID();
  now.saved.introduction.revision=7;
  now.saved.introduction.record.translations.zh='更新的草稿';
  now.saved.sections.find(row=>row.section==='projects').revision=8;
  now.files.revision=9;
  now.files.references=[];
  const current=captureJ5SiteVersion(now);
  const scope={siteId:current.siteId,uid:randomUUID(),sid:randomUUID()};
  const input={requestId:randomUUID(),sourceVersionId:target.id,expected:j5DraftBasis(current)};
  const options={denied:false,unavailableVersion:null,revokeAfterStage:false,failAfterStage:false};
  const observations={draftReads:0,staged:0,versions:[]};
  let state={draft:current,versions:new Map([[target.id,target]]),history:[],audit:[],receipts:new Map(),
    published:{revision:4,versionId:randomUUID()},outbox:[{id:randomUUID()}]};
  let queue=Promise.resolve();
  const repo={
    transaction(siteId,run){
      const task=queue.then(async()=>{
        const next=structuredClone(state);
        let staged=false;
        let receiptKey;
        const result=await run({
          authorize:async subject=>!options.denied&&siteId===scope.siteId&&subject.uid===scope.uid&&
            subject.sid===scope.sid&&(!staged||!options.revokeAfterStage),
          receipt:async (subject,id)=>{
            receiptKey=[subject.uid,subject.sid,id].join(':');
            return next.receipts.get(receiptKey);
          },
          siteVersion:async id=>next.versions.get(id),
          currentDraft:async ()=>{
            observations.draftReads++;
            return next.draft;
          },
          isVersionReadable:async ref=>{
            observations.versions.push(ref.nativeVersion);
            return ref.nativeVersion!==options.unavailableVersion;
          },
          persist:async ({draft,receipt,audit})=>{
            staged=true;
            observations.staged++;
            next.draft=draft;
            next.history.push(structuredClone(draft));
            next.audit.push(audit);
            next.receipts.set(receiptKey,receipt);
            if(options.failAfterStage)throw new Error('fixture storage failure');
          },
        });
        state=structuredClone(next);
        return result;
      });
      queue=task.catch(()=>{});
      return task;
    },
  };
  return {repo,scope,input,target,options,observations,state:()=>structuredClone(state)};
}

test('J5 commits a new private draft, history, audit and receipt once even on concurrent replay',async()=>{
  const {repo,scope,input,target,observations,state}=transactions();
  const before=state();
  const [receipt,replayed]=await Promise.all([
    restoreJ5PrivateDraft(repo,scope,input),
    restoreJ5PrivateDraft(repo,scope,{...input,expected:{...input.expected,
      sections:Object.fromEntries(Object.entries(input.expected.sections).reverse())}}),
  ]);
  const after=state();
  assert.deepEqual(replayed,receipt);
  assert.equal(receipt.destination,'private-draft');
  assert.equal(receipt.sourceVersionId,target.id);
  assert.match(receipt.digest,/^[a-f0-9]{64}$/);
  assert.deepEqual(receipt.basis,j5DraftBasis(after.draft));
  for(const axis of ['introduction','appearance','methodPairs','files']){
    assert.equal(receipt.basis[axis],input.expected[axis]+1);
  }
  for(const [key,value] of Object.entries(input.expected.sections)){
    assert.equal(receipt.basis.sections[key],value+1);
  }
  assert.equal(after.draft.text.introduction.record.translations.zh,target.text.introduction.record.translations.zh);
  assert.deepEqual(after.draft.files.references,target.files.references);
  assert.deepEqual(after.versions,before.versions);
  assert.deepEqual(after.published,before.published);
  assert.deepEqual(after.outbox,before.outbox);
  assert.deepEqual(after.history,[after.draft]);
  assert.equal(after.audit.length,1);
  assert.deepEqual(after.audit[0].before,input.expected);
  assert.deepEqual(after.audit[0].after,receipt.basis);
  assert.equal(after.receipts.size,1);
  assert.equal(observations.staged,1);
  assert.deepEqual(observations.versions,target.files.references.map(ref=>ref.nativeVersion));
  assert.deepEqual(await reconcileJ5PrivateRestore(repo,scope,input),{state:'confirmed',receipt});
  assert.equal(observations.draftReads,1);
  await assert.rejects(restoreJ5PrivateDraft(repo,scope,{...input,sourceVersionId:randomUUID()}),{status:409,code:'IDEMPOTENCY_CONFLICT'});
  await assert.rejects(reconcileJ5PrivateRestore(repo,{...scope,sid:randomUUID()},input),{status:403});
  assert.deepEqual(state(),after);
});

test('J5 rejects a competing original key after the first restore advances the draft basis',async()=>{
  const {repo,scope,input,observations,state}=transactions();
  const [first,second]=await Promise.allSettled([
    restoreJ5PrivateDraft(repo,scope,input),
    restoreJ5PrivateDraft(repo,scope,{...input,requestId:randomUUID()}),
  ]);
  assert.equal(first.status,'fulfilled');
  assert.equal(second.status,'rejected');
  assert.equal(second.reason.code,'J5_RESTORE_STALE_DRAFT');
  assert.equal(observations.staged,1);
  assert.equal(state().receipts.size,1);
});

test('J5 rolls back every effect after a staging failure or final authorization denial',async()=>{
  for(const failure of ['failAfterStage','revokeAfterStage']){
    const {repo,scope,input,options,observations,state}=transactions();
    const before=state();
    options[failure]=true;
    await assert.rejects(restoreJ5PrivateDraft(repo,scope,input),/fixture storage failure|BUSINESS_DENIED/);
    assert.equal(observations.staged,1);
    assert.deepEqual(state(),before);
    assert.deepEqual(await reconcileJ5PrivateRestore(repo,scope,input),{state:'unknown'});
    assert.equal(observations.draftReads,1);
    assert.equal(observations.staged,1);
  }
});

test('J5 missing receipts, unavailable versions and denied scope produce no effects',async()=>{
  const {repo,scope,input,options,observations,state,target}=transactions();
  const before=state();
  assert.deepEqual(await reconcileJ5PrivateRestore(repo,scope,input),{state:'unknown'});
  assert.equal(observations.draftReads,0);
  await assert.rejects(restoreJ5PrivateDraft(repo,{...scope,uid:randomUUID()},input),{status:403});
  await assert.rejects(restoreJ5PrivateDraft(repo,scope,{...input,sourceVersionId:randomUUID()}),{status:404});
  options.unavailableVersion=target.files.references.at(-1).nativeVersion;
  await assert.rejects(restoreJ5PrivateDraft(repo,scope,input),{status:409,code:'J5_RESTORE_UNAVAILABLE_VERSION'});
  assert.equal(observations.staged,0);
  assert.deepEqual(state(),before);
});
