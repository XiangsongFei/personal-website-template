import test from 'node:test';
import assert from 'node:assert/strict';
import {managedTextSource} from '../lib/publication/managed-text-source.ts';
import {emptyTextContent,textSections} from '../lib/editor/resume-text.ts';

function fixture(){
  const siteId=crypto.randomUUID();
  const intro={siteId,state:'ready',revision:1,record:{id:crypto.randomUUID(),position:0,translations:{zh:'简介',en:'Intro'}}};
  const sections=textSections.map(section=>({siteId,section,revision:0,content:emptyTextContent(section)}));
  const readers={readIntroduction:async()=>structuredClone(intro),readSections:async()=>structuredClone({siteId,sections})};
  return {siteId,readers,sections,intro};
}
test('managed text round trip preserves saved bilingual content and section revisions',async()=>{
  const {siteId,readers,sections,intro}=fixture();
  const profile=sections.find(s=>s.section==='profile');
  profile.revision=3;
  profile.content.translations.en.name='Example';
  const saved=await managedTextSource(siteId,readers);
  assert.deepEqual(saved,{siteId,introduction:intro,sections});
  assert.deepEqual(await managedTextSource(siteId,readers,saved),saved);
});
test('reject other sites, stale versions and same-revision content drift',async()=>{
  const {siteId,readers,sections,intro}=fixture();
  const saved=await managedTextSource(siteId,readers);
  await assert.rejects(managedTextSource(crypto.randomUUID(),readers),/SITE_UNAVAILABLE/);
  intro.record.translations.zh='变化';
  await assert.rejects(managedTextSource(siteId,readers,saved),/REVIEW_CHANGED/);
  intro.record.translations.zh='简介';
  sections[0].revision++;
  await assert.rejects(managedTextSource(siteId,readers,saved),/REVIEW_CHANGED/);
});
test('reject inconsistent reads, missing sections and unsaved content at revision zero',async()=>{
  const {siteId,readers,sections,intro}=fixture();
  intro.revision=0;
  await assert.rejects(managedTextSource(siteId,readers),/INVALID_INITIAL/);
  intro.revision=1;
  await assert.rejects(managedTextSource(siteId,{...readers,readIntroduction:async()=>({...intro,revision:intro.revision++})}));
  sections.pop();
  await assert.rejects(managedTextSource(siteId,readers));
});
