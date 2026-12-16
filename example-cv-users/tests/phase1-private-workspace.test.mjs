import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import test from 'node:test';
import {textSections,emptyTextContent} from '../lib/editor/resume-text.ts';
import {fixture,edited} from './fixtures/phase1-private-workspace.mjs';

test('two private sites stay unbound, including untouched sections and an explicitly absent watermark',async()=>{
  const fixtures=await Promise.all([fixture(),fixture()]);
  fixtures[1].observed.closed.credentialWatermark=null;
  const results=await Promise.all(fixtures.map(f=>f.run()));
  assert.notEqual(results[0].ownerId,results[1].ownerId);
  for(const r of results){
    assert.equal(r.status,'SYNTHETIC_MATCH_CLOSED');
    assert.equal(r.executable,false);
    assert.deepEqual([r.domainCount,r.settingsCount,r.addressCount],[0,0,0]);
    assert.equal(r.sections.length,10);
    assert.ok(r.sections.every(s=>s.revision===0));
    assert.deepEqual(r.operations.map(o=>[o.operation,o.basisRevision,o.revision]),[['create_site',null,0]]);
  }
});
test('changed and unchanged introduction saves, per-section counters and historical record IDs',async()=>{
  const f=await edited(),out=await f.run();
  assert.equal(out.status,'SYNTHETIC_MATCH_CLOSED');
  assert.equal(out.operations.length,6);
  assert.deepEqual(out.operations.filter(o=>o.operation==='save_text_draft').map(o=>o.basisRevision).sort(),[0,1]);
  assert.deepEqual(out.sections.filter(s=>s.revision).map(s=>s.revision),[1,1,2]);
  assert.equal(out.closed.credentialWatermark,'1797389411123456');
  assert.doesNotMatch(JSON.stringify(out),/合成名字|Synthetic English|actorSid|canonical_request/);
  for(const name of ['operation_requests','draft_revisions','resume_text_receipts','resume_text_revisions'])
    f.input[name].reverse();
  f.observed.heads.reverse();
  assert.deepEqual(await f.run(),out);
});
for (const changed of [true,false]) {
  for (const [label,mutate] of [
    ['unsupported envelope',op=>op.result_schema_version=2],
    ['missing envelope version',op=>delete op.result_schema_version],
    ['unsupported nested version',op=>op.result.schema_version=2],
    ['matching but unsupported versions',op=>op.result_schema_version=op.result.schema_version=2],
  ]) {
    test(`introduction receipt rejects ${label} (changed=${changed})`,async()=>{
      const f=await edited();
      const op=f.input.operation_requests.find(row=>row.operation==='save_text_draft' && row.result.changed===changed);
      assert.ok(op);
      mutate(op);
      const result=await f.run();
      assert.equal(result.status,'MISMATCH');
      assert.equal(result.executable,false);
    });
  }
}
test('all supported text sections use the editor wire format and independent revision sequences',async()=>{
  const f=await fixture();
  for(const name of textSections)await f.save(name,emptyTextContent(name));
  const result=await f.run();
  assert.equal(result.status,'SYNTHETIC_MATCH_CLOSED');
  assert.deepEqual(result.sections.map(h=>h.revision),[0,...textSections.map(()=>1)]);
});

for(const [label,change] of [
  ['absent section state',f=>delete f.input.section_state],
  ['absent fence observation',f=>delete f.observed.closed.watermarkEverActivated],
  ['absent domain evidence',f=>delete f.input.site_domains],
  ['absent PG text',f=>delete f.input.draft_revisions[0].payload_text],
  ['absent audit',f=>f.input.text_publication_audit.pop()],
  ['absent no-op receipt',f=>f.input.operation_requests.pop()],
  ['absent section receipt',f=>f.input.resume_text_receipts.pop()],
  ['absent current readback',f=>f.observed.heads.pop()],
  ['absent watermark observation',f=>delete f.observed.closed.credentialWatermark],
  ['absent backend count',f=>delete f.observed.closed.backendConnections],
  ['unconfirmed original result',f=>f.observed.operations[0].state='unknown'],
]){
  test(label+' stays unknown',async()=>{
    const f=await edited();change(f);
    const result=await f.run();
    assert.equal(result.status,'UNKNOWN');
    assert.equal(result.executable,false);
  });
}
for(const [label,change] of [
  ['scope marker is not a count',f=>f.observed.closed.scopeRows='CLOSED'],
  ['different section revision',f=>f.input.section_state.revision++],
  ['different site revision',f=>f.input.site.draft_revision++],
  ['wrong receipt schema',f=>f.input.operation_requests[0].result_schema_version=2],
  ['remaining backend',f=>f.observed.closed.backendConnections=1],
  ['active grant',f=>f.observed.closed.activeGrants=1],
  ['open outbox',f=>f.observed.closed.outboxEnabled=true],
  ['address present',f=>f.input.owner_release_addresses.push({})],
  ['domain present',f=>f.input.site_domains.push({})],
  ['site settings present',f=>f.input.site_settings.push({})],
  ['missing locale',f=>f.input.site_locales.pop()],
  ['published revision',f=>f.input.site_publication.publication_revision=1],
  ['cut mismatch',f=>f.observed.cutId=id()],
  ['wrong owner',f=>f.input.site.owner_auth_user_id=id()],
  ['record moved to another section',f=>f.input.resume_text_record_ids[0].section='education'],
  ['missing language',f=>delete f.current('introduction').content.entries[0].translations.en],
  ['wrong Chinese content',f=>f.current('profile').content.translations.zh.name='其他'],
  ['mismatched revision',f=>f.current('profile').revision++],
  ['wrong original key digest',f=>f.input.operation_requests[1].payload_digest='0'.repeat(64)],
  ['wrong initial rendering',f=>f.input.draft_revisions[0].payload_text+=' '],
  ['changed no-op flag',f=>f.input.operation_requests[2].result.changed=true],
  ['audit session mismatch',f=>f.input.text_publication_audit[0].actor_session_id=id()],
  ['duplicate section receipt',f=>f.input.resume_text_receipts.push(f.input.resume_text_receipts[0])],
  ['changed row order',f=>f.input.resume_text_revisions[1].content.entries.reverse()],
  ['missing intermediate revision',f=>f.input.resume_text_revisions.splice(1,1)],
  ['altered digest',f=>f.input.resume_text_receipts[0].digest='0'.repeat(64)],
]){
  test(label+' cannot be accepted',async()=>{
    const f=await edited();change(f);
    const result=await f.run();
    assert.equal(result.status,'MISMATCH');
    assert.deepEqual(Object.keys(result).sort(),['executable','reason','status','version']);
  });
}
test('a cut is stable across asynchronous digest verification',async()=>{
  const f=await edited();
  const result=f.run();
  f.observed.heads.length=0;
  assert.equal((await result).status,'SYNTHETIC_MATCH_CLOSED');
  assert.equal((await f.run()).status,'UNKNOWN');
});

test('bilingual text and repeated rows survive a wire round trip for all ten sections',async()=>{
  const f=await fixture();
  const copy=field=>({zh:{[field]:'中文示例'},en:{[field]:'English sample'}});
  const row=field=>({id:id(),position:0,translations:copy(field)});
  const profile=emptyTextContent('profile');
  for(const lang of ['zh','en'])profile.translations[lang].name=copy('name')[lang].name;
  const data={
    profile,contact:{translations:copy('availability'),focus:[row('detail')],status:[]},
    links:{...emptyTextContent('links'),translations:copy('linkedInLabel')},
    'site-text':{navigation:{},translations:copy('updatedAtLabel')},
    education:{entries:[{...row('title'),category:null}]},
    experience:{entries:[row('description')]},
    projects:{entries:[{...row('title'),methods:{
      zh:[{id:id(),position:0,value:'方法'}],en:[{id:id(),position:0,value:'Method'}]}}]},
    skills:{entries:[row('items')]},awards:{entries:[row('name')]},
  };
  await f.saveIntro({zh:'介绍',en:'Introduction'});
  for(const section of textSections)await f.save(section,data[section]);
  const out=await f.run();
  assert.equal(out.status,'SYNTHETIC_MATCH_CLOSED');
  assert.equal(out.operations.length,11);
  assert.deepEqual(out.sections.map(s=>s.revision),Array(10).fill(1));
  for(const head of f.observed.heads){
    const original=head.content;
    head.content=head.section==='introduction'?{...original,entries:[]}:emptyTextContent(head.section);
    assert.equal((await f.run()).status,'MISMATCH',head.section);
    head.content=original;
  }
  assert.deepEqual(await f.run(),out);
});

test('PostgreSQL bigint columns map from canonical decimal strings without changing JSON or caller data',async()=>{
  const f=await edited(),expected=await f.run();
  for(const records of [[f.input.site,f.input.section_state,f.input.site_publication],
    f.input.draft_revisions,f.input.operation_requests,f.input.text_publication_audit,
    f.input.resume_text_receipts,f.input.resume_text_revisions]){
    for(const row of records)for(const key of Object.keys(row)){
      if(key.endsWith('revision')&&row[key]!==null)row[key]=String(row[key]);
    }
  }
  f.observed.closed.scopeRows='0';
  assert.deepEqual(await f.run(),expected);
  assert.equal(f.input.site.draft_revision,'1');
  for(const malformed of ['1.0','1e0','+1','01',' 1','9007199254740993']){
    f.input.site.draft_revision=malformed;
    assert.equal((await f.run()).status,'MISMATCH');
  }
  f.input.site.draft_revision='1';
  f.observed.closed.scopeRows='00';
  assert.equal((await f.run()).status,'MISMATCH');
});
