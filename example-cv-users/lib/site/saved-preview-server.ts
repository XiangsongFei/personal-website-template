import {deny,uuid} from '../business/protocol.mjs';
import {introductionSnapshot} from '../business/introduction-service.mjs';
import {resumeTextSnapshot} from '../business/resume-text-service.ts';
import {isTextSection,textSections} from '../editor/resume-text.ts';
import {parseSavedPreview,sameSavedPreview,type SavedPreviewSnapshot} from '../editor/saved-preview.ts';

type Readers = {
  readIntroduction: () => Promise<unknown>;
  readSections: () => Promise<{siteId:string;sections:unknown[]}|null>;
};

export async function readSavedPreview({readIntroduction,readSections}:Readers){
  return compareCollections(async()=>{
    const introduction=await readIntroduction();
    const site=await readSections();
    if(!site&&(introduction as {state?:unknown}|null)?.state==='no-site')return null;
    if(!site)return deny('PREVIEW_INCOMPLETE',503) as never;
    const snapshot=parseSavedPreview({...site,introduction});
    if(!snapshot)return deny('PREVIEW_INCOMPLETE',503) as never;
    return snapshot;
  });
}

export async function readBatchedSavedPreview(read:()=>Promise<unknown>){
  return compareCollections(async()=>{
    const raw=await read() as {siteId?:unknown;introduction?:unknown;sections?:unknown};
    if(typeof raw?.siteId!=='string'||!uuid(raw.siteId)||!Array.isArray(raw.sections)||raw.sections.length!==textSections.length)
      return deny('PREVIEW_INCOMPLETE',503) as never;
    const siteId=raw.siteId;
    const sections=raw.sections.map((section: {section?:unknown}|null)=>{
      if(!isTextSection(section?.section))return deny('PREVIEW_INCOMPLETE',503) as never;
      return resumeTextSnapshot(section,siteId,section.section);
    });
    const parsed=parseSavedPreview({siteId,introduction:introductionSnapshot(raw.introduction,siteId),sections});
    if(!parsed)return deny('PREVIEW_INCOMPLETE',503) as never;
    return parsed;
  });
}

async function compareCollections(collect:()=>Promise<SavedPreviewSnapshot|null>){
  // Independent, monotonically versioned reads. A changed or incomplete second
  // collection cannot be described as a coherent private preview.
  const first=await collect();
  const second=await collect();
  if(!first&&!second)return {state:'no-site'} as const;
  if(!first||!second||!sameSavedPreview(first,second))return deny('PREVIEW_CHANGED',409) as never;
  return {state:'ready',snapshot:second} as const;
}
