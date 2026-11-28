import test from 'node:test';
import assert from 'node:assert/strict';
import {resumePreviewSource} from '../lib/editor/resume-preview-source.ts';
import {parseSavedPreview} from '../lib/editor/saved-preview.ts';
import {readSavedPreview} from '../lib/site/saved-preview-server.ts';
import {emptyDraft} from '../lib/editor/draft.ts';
import {textSections,emptyTextContent} from '../lib/editor/resume-text.ts';

function snapshot(){
  const siteId=crypto.randomUUID();
  const introduction={state:'ready',siteId,revision:5,record:{id:crypto.randomUUID(),position:0,translations:{zh:'私有已保存',en:''}}};
  const sections=textSections.map((section,index)=>({siteId,section,revision:index,content:emptyTextContent(section)}));
  return {siteId,introduction,sections};
}

test('local, saved and published previews preserve separate content, revisions, empty values and guides',()=>{
  const snap=snapshot();
  const local={kind:'local',draft:{...emptyDraft,introduction:{zh:'未保存',en:''}},guides:{},showExamples:true};
  const visible=resumePreviewSource(local,'zh');
  assert.equal(visible.preview.content.introduction.zh,'未保存');
  assert.ok(visible.preview.exampleField('introduction','introduction','en'));
  const saved=resumePreviewSource({kind:'saved',snapshot:snap},'en');
  assert.equal(saved.preview.content.introduction.zh,'私有已保存');
  assert.equal(saved.preview.content.introduction.en,'');
  assert.equal(saved.revisions.introduction,5);
  assert.equal(saved.revisions['site-text'],textSections.indexOf('site-text'));
  assert.equal(saved.preview.exampleField('profile','name','en'),undefined);

  const immutable=structuredClone(snap);
  immutable.introduction.record.translations={zh:'公开旧版本'};
  const publication={state:'ready',siteId:snap.siteId,publicationRevision:2,snapshot:immutable};
  snap.introduction.record.translations.zh='新保存不会改写旧快照';
  const published=resumePreviewSource({kind:'published',publication},'en');
  assert.equal(published.preview.content.introduction.zh,'公开旧版本');
  assert.equal(published.preview.content.introduction.en,'');
  assert.equal(published.revision,2);
  assert.equal(published.preview.exampleField('profile','name','en'),undefined);
  for(const state of ['unavailable','denied','unpublished','withdrawn'])
    assert.equal(resumePreviewSource({kind:'published',publication:{state}},'en'),undefined);
  assert.equal(resumePreviewSource({kind:'published',publication:{...publication,siteId:crypto.randomUUID()}},'zh'),undefined);
});

test('published preview requires a complete trusted snapshot and only canonical public links',()=>{
  const saved=snapshot();
  const links=saved.sections.find(section=>section.section==='links');
  links.content.shared.github='https://example.invalid/portfolio';
  links.content.shared.email='portfolio@example.invalid';
  const publication={state:'ready',siteId:saved.siteId,publicationRevision:1,snapshot:saved};
  const view=()=>resumePreviewSource({kind:'published',publication},'zh');
  assert.equal(view().preview.content.links.shared.github,'https://example.invalid/portfolio');
  assert.equal(view().preview.content.links.shared.email,'portfolio@example.invalid');
  links.content.shared.github='ftp://example.invalid/portfolio';
  assert.equal(view(),undefined);
  links.content.shared.github='https://example.invalid/portfolio';
  delete links.content.shared.email;
  assert.equal(view(),undefined);
  saved.sections.pop();
  assert.equal(view(),undefined);
});

test('saved preview rejects missing, duplicate, mismatched and invalid sections',()=>{
  const snap=snapshot();
  const {sections}=snap;
  for(const invalid of [sections.slice(1),[...sections.slice(1),sections[1]],[null,...sections.slice(1)],
    [{...sections[0],siteId:crypto.randomUUID()},...sections.slice(1)],
    [{...sections[0],revision:-1},...sections.slice(1)]])
    assert.equal(parseSavedPreview({...snap,sections:invalid}),undefined);
  assert.deepEqual(parseSavedPreview({...snap,sections:sections.toReversed()}).sections.map(row=>row.section),textSections);
});

test('two complete reads handle mixed revisions and reject changes in either revision or content',async()=>{
  const snap=snapshot();
  async function read(second){
    let pass=0;
    return readSavedPreview({
      readIntroduction:async()=>snap.introduction,
      readSections:async()=>pass++===0?snap:second,
    });
  }
  assert.equal((await read(snap)).state,'ready');
  const updated=structuredClone(snap);
  updated.sections[0].revision++;
  await assert.rejects(read(updated),error=>error.code==='PREVIEW_CHANGED'&&error.status===409);
  const inconsistent=structuredClone(snap);
  inconsistent.sections[0].content.translations.zh.name='改变但未递增';
  await assert.rejects(read(inconsistent),error=>error.code==='PREVIEW_CHANGED');
  await assert.rejects(read({...snap,sections:[]}),error=>error.code==='PREVIEW_INCOMPLETE');
  assert.deepEqual(await readSavedPreview({
    readIntroduction:async()=>({state:'no-site'}),readSections:async()=>null,
  }),{state:'no-site'});
});
