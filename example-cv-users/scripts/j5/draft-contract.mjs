import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {
  defaultPreviewAppearance,optionalPreviewSections,previewChineseFonts,previewEnglishFonts,
  previewFonts,previewHeadingFonts,previewHex,previewLayouts,previewPalettes,
} from '../../lib/editor/preview-appearance.ts';

const pick=(values,value,label)=>{
  assert.ok(values.includes(value),'J5_APPEARANCE_'+label);
  return value;
};

export function captureJ5Appearance(stored){
  if(stored===undefined)return {revision:0,appearance:structuredClone(defaultPreviewAppearance)};
  const {revision,appearance}=stored;
  assert.ok(Number.isSafeInteger(revision)&&revision>0,'J5_APPEARANCE_REVISION');
  const {palette,font,layout,hidden,customColors,customFonts}=appearance;
  assert.ok(Array.isArray(hidden)&&new Set(hidden).size===hidden.length&&
    hidden.every(name=>optionalPreviewSections.includes(name)),'J5_APPEARANCE_HIDDEN');
  const background=previewHex(customColors.background);
  const accent=previewHex(customColors.accent);
  assert.ok(background&&accent,'J5_APPEARANCE_COLORS');
  return {
    revision,appearance:{
      palette:pick(previewPalettes,palette,'PALETTE'),
      font:pick(previewFonts,font,'FONT'),
      layout:pick(previewLayouts,layout,'LAYOUT'),
      hidden:optionalPreviewSections.filter(name=>hidden.includes(name)),
      customColors:{background,accent},
      customFonts:{
        zh:pick(previewChineseFonts,customFonts.zh,'ZH_FONT'),
        en:pick(previewEnglishFonts,customFonts.en,'EN_FONT'),
        heading:pick(previewHeadingFonts,customFonts.heading,'HEADING_FONT'),
      },
    },
  };
}

export function captureJ5ProjectMethodPairs(projects,storedPairs=[]){
  const byProject=new Map(projects.map(project=>[project.id,project.methods]));
  assert.equal(byProject.size,projects.length,'J5_PROJECT_DUPLICATE_ID');
  const pairs=new Set(),methods=new Set();
  return storedPairs.map(({id,projectId,zhMethodId,enMethodId})=>{
    assert.ok([id,projectId,zhMethodId,enMethodId].every(uuid)&&!pairs.has(id),'J5_METHOD_PAIR_ID');
    assert.notEqual(zhMethodId,enMethodId,'J5_METHOD_PAIR_ID');
    const records=byProject.get(projectId);
    assert.ok(records,'J5_METHOD_PAIR_PROJECT');
    for(const [locale,methodId] of [['zh',zhMethodId],['en',enMethodId]]){
      const scoped=projectId+'/'+locale+'/'+methodId;
      assert.ok(records[locale].some(row=>row.id===methodId)&&!methods.has(scoped),'J5_METHOD_PAIR_MEMBERSHIP');
      methods.add(scoped);
    }
    pairs.add(id);
    return {id,projectId,zhMethodId,enMethodId};
  }).sort((a,b)=>a.id.localeCompare(b.id));
}
