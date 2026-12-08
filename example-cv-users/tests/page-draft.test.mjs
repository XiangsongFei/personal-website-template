import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyDraft, moduleIsDirty} from '../lib/editor/draft.ts';
import {copyPageDraft, pageDraftOwners} from '../lib/editor/page-draft.ts';

test('each editor page only overlays its own website copy onto the saved resource', () => {
  const saved = structuredClone(emptyDraft);
  saved['site-text'].translations.zh = {updatedAtLabel:'已保存更新时间', educationLabel:'已保存学历'};
  const draft = structuredClone(saved);
  draft['site-text'].translations.zh = {
    updatedAtLabel:'新更新时间', educationLabel:'未保存学历', projectHeading:'项目标题',
    kaggleLabel:'全站项目', portfolioLabel:'PDF 按钮',
  };
  draft['site-text'].translations.en = {updatedAtLabel:'Updated', projectHeading:'Projects'};
  draft['site-text'].navigation.en = {projects:'Project navigation'};

  const profile = copyPageDraft(saved,draft,'profile','site-text');
  assert.deepEqual(profile['site-text'], {translations:{
    zh:{educationLabel:'已保存学历',updatedAtLabel:'新更新时间'}, en:{updatedAtLabel:'Updated'},
  },navigation:{}});
  assert.deepEqual(pageDraftOwners('projects'), ['projects','site-text']);
  assert.deepEqual(copyPageDraft(saved,draft,'projects','site-text')['site-text'].translations.zh,
    {...saved['site-text'].translations.zh, projectHeading:'项目标题',kaggleLabel:'全站项目'});
  const siteText = copyPageDraft(saved,draft,'site-text','site-text');
  assert.deepEqual(siteText['site-text'].translations.zh,{...saved['site-text'].translations.zh,portfolioLabel:'PDF 按钮'});
  assert.deepEqual(siteText['site-text'].navigation,draft['site-text'].navigation);
});

test('undo restores saved page values and retains unsaved fields owned by other pages', () => {
  const saved = structuredClone(emptyDraft);
  saved.profile.translations.en.name = 'Saved name';
  saved['site-text'].translations.zh = {updatedAtLabel:'保存的标签'};
  const draft = structuredClone(saved);
  draft.profile.translations.en = {...draft.profile.translations.en,name:'Local name',contactStatusHeading:'Other edit'};
  draft['site-text'].translations.zh = {updatedAtLabel:'尚未保存',projectHeading:'项目编辑中'};
  draft['site-text'].translations.en = {updatedAtLabel:'Unsaved label'};
  const result = pageDraftOwners('profile').reduce((next,owner)=>copyPageDraft(next,saved,'profile',owner),draft);
  assert.equal(result.profile.translations.en.name,'Saved name');
  assert.equal(result.profile.translations.en.contactStatusHeading,'Other edit');
  assert.deepEqual(result['site-text'].translations.zh,{updatedAtLabel:'保存的标签',projectHeading:'项目编辑中'});
  assert.equal(result['site-text'].translations.en,undefined);
  assert.equal(moduleIsDirty(result,'site-text',saved),true);
  const contact = copyPageDraft(saved,draft,'contact','profile');
  assert.equal(contact.profile.translations.en.name,'Saved name');
  assert.equal(contact.profile.translations.en.contactStatusHeading,'Other edit');
});
