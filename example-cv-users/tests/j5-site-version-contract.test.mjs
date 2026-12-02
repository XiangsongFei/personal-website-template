import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {isDeepStrictEqual} from 'node:util';
import {defaultPreviewAppearance,previewPalettes} from '../lib/editor/preview-appearance.ts';
import {exampleDraft} from '../lib/publication/model.ts';
import {captureJ5SiteVersion,j5DraftBasis,planJ5PrivateRestore} from '../scripts/j5/site-version-contract.mjs';
import {createJ5SiteVersion,reconcileJ5SiteVersion} from '../scripts/j5/create-site-version-transaction.mjs';
import {readJ5SiteVersionComparison} from '../scripts/j5/read-site-version.mjs';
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

function transactions({withFiles=false}={}){
  const historical=fixture();
  const target=captureJ5SiteVersion(historical);
  const now=structuredClone(historical);
  now.id=randomUUID();
  now.saved.introduction.revision=7;
  now.saved.introduction.record.translations.zh='更新的草稿';
  now.saved.sections.find(row=>row.section==='projects').revision=8;
  now.files.revision=9;
  now.files.references=withFiles?now.files.references.map(ref=>({...ref,nativeVersion:randomUUID()})):[];
  const current=captureJ5SiteVersion(now);
  const scope={siteId:current.siteId,uid:randomUUID(),sid:randomUUID()};
  const input={requestId:randomUUID(),sourceVersionId:target.id,expected:j5DraftBasis(current)};
  const options={denied:false,unavailableVersion:null,revokeAfterStage:false,failAfterStage:false};
  const observations={draftReads:0,staged:0,versions:[]};
  let state={draft:current,versions:new Map([[target.id,target]]),history:[],audit:[],receipts:new Map(),
    published:{revision:4,versionId:randomUUID()},outbox:[{id:randomUUID()}]};
  let queue=Promise.resolve();
  function commit(mutate){
    const task=queue.then(async()=>{
      const next=structuredClone(state);
      const result=await mutate(next);
      state=structuredClone(next);
      return result;
    });
    queue=task.catch(()=>{});
    return task;
  }
  const repo={
    transaction(siteId,run){
      return commit(async next=>{
        let staged=false;
        let receiptKey;
        function stage(receipt,audit){
          staged=true;
          observations.staged++;
          next.audit.push(audit);
          next.receipts.set(receiptKey,receipt);
          if(options.failAfterStage)throw new Error('fixture storage failure');
        }
        return run({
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
          lockedDraftSnapshot:async ()=>{
            observations.draftReads++;
            const {text,appearance,methodPairs,files}=next.draft;
            return {saved:text,appearance:appearance.revision?{...appearance,siteId}:undefined,
              methodPairs:{...methodPairs,siteId},files:{...files,siteId}};
          },
          isVersionReadable:async ref=>{
            observations.versions.push(ref.nativeVersion);
            await options.beforeFileCheck?.();
            return ref.nativeVersion!==options.unavailableVersion;
          },
          persist:async ({draft,receipt,audit})=>{
            next.draft=draft;
            next.history.push(structuredClone(draft));
            stage(receipt,audit);
          },
          insertVersion:async ({version,receipt,audit})=>{
            assert.ok(!next.versions.has(version.id));
            next.versions.set(version.id,version);
            stage(receipt,audit);
          },
        });
      });
    },
  };
  return {repo,scope,input,target,options,observations,state:()=>structuredClone(state),
    editDraft:update=>commit(next=>update(next.draft))};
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
  const outcomes=await Promise.allSettled([
    restoreJ5PrivateDraft(repo,scope,input),
    restoreJ5PrivateDraft(repo,scope,{...input,requestId:randomUUID()}),
  ]);
  assert.equal(outcomes.filter(outcome=>outcome.status==='fulfilled').length,1);
  assert.equal(outcomes.find(outcome=>outcome.status==='rejected').reason.code,'J5_RESTORE_STALE_DRAFT');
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

test('J5 named snapshot remains immutable while two text sections and an image advance',async()=>{
  const {repo,scope,input,options,observations,state,editDraft}=transactions({withFiles:true});
  const cmd={requestId:randomUUID(),name:'  交付前版本  ',expected:input.expected};
  const before=state();
  const fileCheck=Promise.withResolvers();
  const release=Promise.withResolvers();
  options.beforeFileCheck=()=>{
    fileCheck.resolve();
    return release.promise;
  };
  const saving=createJ5SiteVersion(repo,scope,cmd);
  const reachedFileCheck=await Promise.race([fileCheck.promise.then(()=>true),saving.then(()=>false)]);
  assert.equal(reachedFileCheck,true);
  const newNativeVersion=randomUUID();
  const editing=editDraft(draft=>{
    draft.text.introduction.revision++;
    draft.text.introduction.record.translations.zh='继续修改简介';
    const projects=draft.text.sections.find(row=>row.section==='projects');
    projects.revision++;
    projects.content.entries[0].translations.en.title='Edited project';
    draft.files.revision++;
    draft.files.references.find(ref=>ref.slot.startsWith('project:')).nativeVersion=newNativeVersion;
  });
  release.resolve();
  const receipt=await saving;
  await editing;

  const after=state();
  const version=after.versions.get(receipt.versionId);
  assert.equal(version.name,'交付前版本');
  assert.equal(version.siteId,scope.siteId);
  assert.deepEqual(version.text,before.draft.text);
  assert.deepEqual(version.files,before.draft.files);
  assert.deepEqual(version.appearance,before.draft.appearance);
  assert.deepEqual(version.methodPairs,before.draft.methodPairs);
  assert.ok(after.draft.files.references.some(ref=>ref.nativeVersion===newNativeVersion));
  assert.equal(after.versions.size,before.versions.size+1);
  assert.deepEqual(after.published,before.published);
  assert.deepEqual(after.outbox,before.outbox);
  assert.deepEqual(after.audit,[{action:'create-site-version',actorId:scope.uid,siteId:scope.siteId,
    requestId:cmd.requestId,versionId:receipt.versionId,basis:cmd.expected}]);
  assert.deepEqual(await reconcileJ5SiteVersion(repo,scope,cmd),{state:'confirmed',receipt});
  assert.deepEqual(await createJ5SiteVersion(repo,scope,{...cmd,name:'交付前版本'}),receipt);
  assert.equal(observations.draftReads,1);
  await assert.rejects(createJ5SiteVersion(repo,scope,{...cmd,name:'另一个版本'}),{code:'IDEMPOTENCY_CONFLICT'});
  await assert.rejects(restoreJ5PrivateDraft(repo,scope,{...input,requestId:cmd.requestId}),{code:'IDEMPOTENCY_CONFLICT'});
  await assert.rejects(createJ5SiteVersion(repo,scope,{...cmd,requestId:randomUUID()}),{code:'J5_VERSION_STALE_DRAFT'});
  assert.deepEqual(state(),after);
});

test('J5 named snapshot fails atomically for unavailable assets or commit-time authorization loss',async()=>{
  const {repo,scope,input,options,observations,state}=transactions({withFiles:true});
  const cmd={requestId:randomUUID(),name:'Candidate',expected:input.expected};
  const before=state();
  assert.deepEqual(await reconcileJ5SiteVersion(repo,scope,cmd),{state:'unknown'});
  assert.equal(observations.draftReads,0);
  await assert.rejects(createJ5SiteVersion(repo,scope,{...cmd,name:'\tCandidate'}),{code:'J5_VERSION_NAME'});
  await assert.rejects(createJ5SiteVersion(repo,{...scope,uid:randomUUID()},cmd),{status:403});
  assert.equal(observations.draftReads,0);
  options.unavailableVersion=before.draft.files.references[0].nativeVersion;
  await assert.rejects(createJ5SiteVersion(repo,scope,cmd),{code:'J5_FILE_VERSION_UNAVAILABLE'});
  assert.equal(observations.staged,0);
  options.unavailableVersion=null;
  options.revokeAfterStage=true;
  await assert.rejects(createJ5SiteVersion(repo,scope,cmd),{status:403});
  assert.equal(observations.staged,1);
  assert.deepEqual(state(),before);
});

function comparisonFixture(){
  const old=fixture();
  const {siteId}=old.saved;
  const projects=input=>input.saved.sections.find(row=>row.section==='projects');
  const project=(position,title)=>({id:randomUUID(),position,translations:{en:{title}},methods:{zh:[],en:[]}});
  const method=(position,value)=>({id:randomUUID(),position,value});
  const entries=projects(old).content.entries;
  entries.push(project(1,'Unchanged project'),project(2,'Removed project'));
  const [a,b,c]=entries;
  a.methods.zh.push(method(0,'规划'),method(1,'实施'));
  a.methods.en.push(method(0,'Plan'),method(1,'Implement'));
  const pair={id:randomUUID(),projectId:a.id,zhMethodId:a.methods.zh[0].id,enMethodId:a.methods.en[0].id};
  old.methodPairs={siteId,revision:1,entries:[pair]};

  const next=structuredClone(old);
  next.id=randomUUID();
  next.name='Second version';
  next.saved.introduction.revision++;
  next.saved.introduction.record.translations.zh='新中文简介';
  next.saved.introduction.record.translations.en='New English introduction';
  const [changed,stable]=projects(next).content.entries;
  const added=project(2,'New project');
  changed.position=1;
  changed.translations.zh.title='改名后的项目';
  changed.methods.en[1].value='Implementation';
  stable.position=0;
  projects(next).revision++;
  projects(next).content.entries=[stable,changed,added];
  next.methodPairs.revision++;
  next.methodPairs.entries[0].enMethodId=changed.methods.en[1].id;
  next.appearance={siteId,revision:1,appearance:{...defaultPreviewAppearance,
    palette:previewPalettes.find(name=>name!==defaultPreviewAppearance.palette),hidden:['projects']}};
  const pdf=next.files.references.find(ref=>ref.slot==='pdf-zh');
  pdf.nativeVersion=randomUUID();
  next.files.revision++;
  next.files.references=next.files.references.filter(ref=>ref.slot!=='pdf-en');
  next.files.references.push({...old.files.references[1],slot:'project:'+added.id,assetId:randomUUID(),nativeVersion:randomUUID()});

  const before=captureJ5SiteVersion(old),after=captureJ5SiteVersion(next);
  const scope={uid:randomUUID(),sid:randomUUID(),siteId};
  return {scope,before,after,ids:{first:a.id,second:b.id,removed:c.id,added:added.id,pair:pair.id,
    zhMethod:a.methods.zh[0].id,enMethod:changed.methods.en[1].id}};
}

test('J5 privately compares named versions and current saved draft with existing text diffs and fixed file metadata',async()=>{
  const {scope,before,after,ids}=comparisonFixture();
  const versions=new Map([[before.id,before],[after.id,after]]);
  let savedReads=0;
  const inputs=structuredClone({before,after});
  // A history lookup cannot turn a reference into a download or native locator.
  const repo={transaction:async (siteId,run)=>{
    assert.equal(siteId,scope.siteId);
    return run({
      authorizeHistory:async subject=>isDeepStrictEqual(subject,scope),
      siteVersion:async id=>versions.get(id),
      currentDraft:async ()=>{
        savedReads++;
        return {...after,id:undefined,name:undefined,files:{...after.files,
          references:after.files.references.map(ref=>({...ref,path:'private/example-object'}))}};
      },
    });
  }};
  const result=await readJ5SiteVersionComparison(repo,scope,{beforeId:before.id,afterId:null});
  assert.equal(result.cacheControl,'private, no-store');
  assert.equal(result.before.name,before.name);
  assert.equal(result.after.source,'current-saved');
  assert.equal(result.after.id,null);
  assert.deepEqual(result.after.basis,j5DraftBasis(after));
  assert.equal(Object.keys(result.after.sections).length,10);
  const {sections,appearance,methodPairs,files}=result.changes;
  assert.deepEqual(sections.introduction.map(({kind,locale,after})=>[kind,locale,after]),[
    ['changed','zh','新中文简介'],['changed','en','New English introduction'],
  ]);
  const projectChanges=sections.projects;
  assert.deepEqual(projectChanges.filter(change=>change.kind==='moved').map(change=>change.item),[ids.first,ids.second]);
  assert.ok(projectChanges.some(change=>change.kind==='removed'&&change.item===ids.removed));
  assert.ok(projectChanges.some(change=>change.kind==='added'&&change.item===ids.added));
  assert.ok(projectChanges.some(change=>change.locale==='zh'&&change.item===ids.first&&change.after==='改名后的项目'));
  assert.ok(projectChanges.some(change=>change.locale==='en'&&change.item===ids.enMethod&&change.after==='Implementation'));
  assert.deepEqual(methodPairs.map(change=>[change.item,change.locale,change.after]),[[ids.pair,'en',ids.enMethod]]);
  assert.deepEqual(appearance.map(change=>change.field),['palette','visibility:projects']);
  assert.deepEqual(files,[
    {slot:'pdf-en',action:'removed'},{slot:'pdf-zh',action:'replaced'},{slot:'project:'+ids.added,action:'attached'},
  ]);
  const transport=JSON.stringify(result);
  for(const file of [...before.files.references,...after.files.references]){
    for(const secret of [file.assetId,file.nativeVersion,file.sha256,'private/example-object']){
      assert.equal(transport.includes(secret),false);
    }
  }
  const history=await readJ5SiteVersionComparison(repo,scope,{beforeId:before.id,afterId:after.id});
  assert.equal(history.after.source,'named');
  assert.equal(history.after.name,'Second version');
  assert.deepEqual(history.changes,result.changes);
  assert.equal(savedReads,1);
  assert.deepEqual({before,after},inputs);
});

test('J5 history comparison denies mismatched scope, foreign or missing versions, corrupt references and late revocation',async()=>{
  const {scope,before,after}=comparisonFixture();
  let authorizationChecks=0,reads=0,revoking=false;
  const foreign={...after,siteId:randomUUID()};
  const corrupt={...after,files:{...after.files,
    references:after.files.references.map(ref=>({...ref,siteId:foreign.siteId}))}};
  let selected=after;
  const repo={transaction:async (_,run)=>run({
    authorizeHistory:async subject=>{
      authorizationChecks++;
      return isDeepStrictEqual(subject,scope)&&(!revoking||authorizationChecks===1);
    },
    siteVersion:async id=>{
      reads++;
      if(id===before.id)return before;
      if(id===after.id)return selected;
    },
    currentDraft:async()=>assert.fail('historical comparison must not read the current draft'),
  })};
  const query={beforeId:before.id,afterId:after.id};
  await assert.rejects(readJ5SiteVersionComparison(repo,{...scope,sid:randomUUID()},query),{status:403});
  assert.equal(reads,0);
  selected=foreign;
  await assert.rejects(readJ5SiteVersionComparison(repo,scope,query),{status:404,code:'VERSION_UNAVAILABLE'});
  await assert.rejects(readJ5SiteVersionComparison(repo,scope,{...query,afterId:randomUUID()}),{status:404});
  selected=corrupt;
  await assert.rejects(readJ5SiteVersionComparison(repo,scope,query),{status:503,code:'HISTORY_UNAVAILABLE'});
  selected=after;
  revoking=true;
  authorizationChecks=0;
  await assert.rejects(readJ5SiteVersionComparison(repo,scope,query),{status:403});
  assert.equal(authorizationChecks,2);
});
