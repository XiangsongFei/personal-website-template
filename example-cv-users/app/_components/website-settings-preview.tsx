'use client';

import type {EditFeedback} from '../../lib/editor/bilingual-review';
import {emptyDraft,type LocalDraft} from '../../lib/editor/draft';
import type {PreviewAppearance} from '../../lib/editor/preview-appearance';
import {experienceProjectIds} from '../../lib/assets/local-experience';
import {useAssetWorkspace,type AssetProjection} from './private-assets';
import {SitePreviewDialog} from './site-preview-dialog';
import {usePreviewCapabilities,useWorkspaceDraft} from './workspace-draft';

export type SettingsPreview={
  appearance:PreviewAppearance;
  onAppearance:(value:PreviewAppearance)=>void;
  assets?:AssetProjection;
  modified:readonly EditFeedback[];
  showExamples:boolean;
};

export function WebsiteSettingsPreview({scope,editorDraft,editorPreview,appearance,onAppearance,onClose}:{
  scope:string;
  editorDraft?:LocalDraft;
  editorPreview?:SettingsPreview;
  appearance:PreviewAppearance;
  onAppearance:(value:PreviewAppearance)=>void;
  onClose:()=>void;
}){
  const capabilities=usePreviewCapabilities();
  const workspace=useWorkspaceDraft(emptyDraft,'profile',!editorPreview&&!!capabilities.introduction,!editorPreview&&!!capabilities.text);
  const draft=editorDraft??workspace.draft;
  const assets=useAssetWorkspace(scope,!editorPreview&&!!capabilities.privateAssets,!editorPreview&&!!capabilities.fileExperience,
    experienceProjectIds(draft.projects));
  return <SitePreviewDialog panel="appearance" scope={scope} draft={draft}
    dirty={workspace.dirtyModules.length>0} guides={workspace.guideOverrides}
    modified={editorPreview?.modified??workspace.modified} showExamples={editorPreview?.showExamples??true}
    savedEnabled={false} assets={editorPreview?editorPreview.assets:assets}
    appearance={editorPreview?.appearance??appearance} onAppearance={editorPreview?.onAppearance??onAppearance}
    onClose={onClose}/>;
}
