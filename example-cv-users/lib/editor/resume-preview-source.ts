import {emptyDraft,type ContentLocale,type LocalDraft} from './draft.ts';
import {introductionText} from './introduction-dto.ts';
import {buildPreview,type GuideOverrides} from './preview-model.ts';
import {applyTextContent,type TextSection} from './resume-text.ts';
import {parseSavedPreview,type SavedPreviewSnapshot} from './saved-preview.ts';

export type PublishedPreview =
  | {state:'unpublished'|'withdrawn'|'unavailable'|'denied'}
  | {state:'ready';siteId:string;publicationRevision:number;snapshot:unknown};

type Source =
  | {kind:'local';draft:LocalDraft;guides:GuideOverrides;showExamples:boolean}
  | {kind:'saved';snapshot:unknown}
  | {kind:'published';publication:PublishedPreview};

function snapshotDraft(snapshot:SavedPreviewSnapshot){
  let draft={...emptyDraft,introduction:introductionText(snapshot.introduction)};
  const revisions:Partial<Record<TextSection|'introduction',number>>={introduction:snapshot.introduction.revision};
  for(const section of snapshot.sections){
    draft=applyTextContent(draft,section.section,section.content);
    revisions[section.section]=section.revision;
  }
  return {draft,revisions};
}

/** Published input must come from a trusted immutable snapshot adapter. */
export function resumePreviewSource(source:Source,locale:ContentLocale){
  if(source.kind==='local')return {kind:source.kind,locale,preview:buildPreview(source.draft,source.guides,source.showExamples)};
  if(source.kind==='published'){
    const p=source.publication;
    if(p.state!=='ready'||!Number.isSafeInteger(p.publicationRevision)||p.publicationRevision<1)return;
    const snapshot=parseSavedPreview(p.snapshot);
    if(!snapshot||snapshot.siteId!==p.siteId)return;
    return {kind:source.kind,locale,revision:p.publicationRevision,preview:buildPreview(snapshotDraft(snapshot).draft,{},false)};
  }
  const snapshot=parseSavedPreview(source.snapshot);
  if(!snapshot)return;
  const {draft,revisions}=snapshotDraft(snapshot);
  return {kind:source.kind,locale,revisions,preview:buildPreview(draft,{},false)};
}
