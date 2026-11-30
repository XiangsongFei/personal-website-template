import {emptyDraft} from '../editor/draft.ts';
import {emptyTextContent,textContent,textSections} from '../editor/resume-text.ts';
import type {SavedPreviewSnapshot} from '../editor/saved-preview.ts';
import type {PublishedPreview} from '../editor/resume-preview-source.ts';

export const publicationPath='/api/sites/publication';
export type PublicationAction = 'publish'|'update'|'withdraw'|'republish';

export const domainExamples = [
  {type:'platform', example:'portfolio.example.invalid'},
  {type:'custom', example:'cv.example.invalid'},
  {type:'rental', example:null},
] as const;

const exampleSite='65e62e3a-ea73-4b66-9c29-fc45196f35ae';
const exampleRecord='ddbf0f59-0ae5-494b-8da3-f915613f926c';

export function exampleDraft(revision:number):SavedPreviewSnapshot {
  const sample=revision===1
    ? {zh:'这是第一版已保存的示例内容。',en:'This is the first saved example.'}
    : {zh:'这是更新后已保存的示例内容。',en:'This is the updated saved example.'};
  const draft={...emptyDraft,profile:{...emptyDraft.profile,
    translations:{zh:{...emptyDraft.profile.translations.zh,name:'示例履历'},en:{...emptyDraft.profile.translations.en,name:'Example portfolio'}}}};
  return {siteId:exampleSite,introduction:{state:'ready',siteId:exampleSite,revision,
    record:{id:exampleRecord,position:0,translations:sample}},
    sections:textSections.map(section=>({siteId:exampleSite,section,revision:section==='profile'?1:0,
      content:section==='profile'?textContent(section,draft):emptyTextContent(section)}))};
}

export type ExamplePublication = {
  active:SavedPreviewSnapshot|null; revision:number; savedRevision:number;
};
export const initialExample:ExamplePublication={active:null,revision:0,savedRevision:1};

export function actionFor(example:ExamplePublication):PublicationAction|undefined {
  if(example.active)return example.savedRevision!==example.active.introduction.revision?'update':undefined;
  return example.revision?'republish':'publish';
}

export function changeExample(example:ExamplePublication,action:PublicationAction):ExamplePublication {
  if(action==='withdraw')return example.active?{...example,active:null,revision:example.revision+1}:example;
  if(action!==actionFor(example))return example;
  return {...example,active:exampleDraft(example.savedRevision),revision:example.revision+1};
}

export function examplePreview(example:ExamplePublication):PublishedPreview {
  if(example.active)return {state:'ready',siteId:example.active.siteId,publicationRevision:example.revision,snapshot:example.active};
  return {state:example.revision?'withdrawn':'unpublished'};
}

export const publicationStates=['unpublished','published','pending-update','withdrawn'] as const;
export type PublicationState=(typeof publicationStates)[number];

export function exampleStatus(example:ExamplePublication):PublicationState {
  switch(actionFor(example)){
    case 'publish':return 'unpublished';
    case 'update':return 'pending-update';
    case 'republish':return 'withdrawn';
    default:return 'published';
  }
}

export function exampleScenario(status:PublicationState):ExamplePublication {
  const published=changeExample(initialExample,'publish');
  switch(status){
    case 'unpublished':return initialExample;
    case 'published':return published;
    case 'pending-update':return {...published,savedRevision:2};
    case 'withdrawn':return changeExample(published,'withdraw');
  }
}
