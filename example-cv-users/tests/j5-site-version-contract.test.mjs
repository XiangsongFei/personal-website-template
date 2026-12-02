import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {exampleDraft} from '../lib/publication/model.ts';
import {captureJ5SiteVersion,j5DraftBasis,planJ5PrivateRestore} from '../scripts/j5/site-version-contract.mjs';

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

test('J5 legacy sites without method-pair or appearance rows capture and restore the empty defaults',()=>{
  const input=fixture();
  const legacy=captureJ5SiteVersion({...input,appearance:null,methodPairs:undefined});
  assert.deepEqual(legacy.methodPairs,{revision:0,entries:[]});
  assert.deepEqual(captureJ5SiteVersion({...input,methodPairs:null}),legacy);
  const plan=planJ5PrivateRestore({siteId:legacy.siteId,requestId:randomUUID(),target:legacy,current:legacy,
    expected:j5DraftBasis(legacy),isVersionReadable:()=>true});
  assert.equal(legacy.appearance.revision,0);
  assert.deepEqual(plan.content.methodPairs,[]);
  assert.throws(()=>captureJ5SiteVersion({...input,methodPairs:{...input.methodPairs,siteId:randomUUID()}}),/J5_PAIR_SITE/);
  assert.throws(()=>captureJ5SiteVersion({...input,methodPairs:{siteId:legacy.siteId,revision:1}}),/J5_PAIR_ENTRIES/);
});

test('J5 restore plans only a private draft and checks every independent CAS coordinate and pinned version',()=>{
  const input=fixture();
  const target=captureJ5SiteVersion(input);
  const current=captureJ5SiteVersion({...input,id:randomUUID(),files:{...input.files,revision:4}});
  const command={siteId:target.siteId,requestId:randomUUID(),target,current,expected:j5DraftBasis(current),
    isVersionReadable:ref=>target.files.references.some(row=>row.nativeVersion===ref.nativeVersion)};
  const plan=planJ5PrivateRestore(command);
  assert.equal(plan.destination,'private-draft');
  assert.deepEqual(Object.keys(plan).sort(),['siteId','requestId','sourceVersionId','destination','expected','content','auditAction'].sort());
  assert.deepEqual(plan.content.files,target.files.references);
  for(const field of ['introduction','appearance','methodPairs','files'])
    assert.throws(()=>planJ5PrivateRestore({...command,expected:{...command.expected,[field]:99}}),/J5_RESTORE_STALE_DRAFT/);
  assert.throws(()=>planJ5PrivateRestore({...command,expected:{
    ...command.expected,sections:{...command.expected.sections,projects:99},
  }}),/J5_RESTORE_STALE_DRAFT/);
  assert.throws(()=>planJ5PrivateRestore({...command,siteId:randomUUID()}),/J5_RESTORE_SITE/);
  assert.throws(()=>planJ5PrivateRestore({...command,isVersionReadable:()=>false}),/J5_RESTORE_UNAVAILABLE_VERSION/);
});
