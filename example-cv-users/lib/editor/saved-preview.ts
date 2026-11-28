import {uuid} from '../business/protocol.mjs';
import {parseIntroduction, type Introduction} from './introduction-dto.ts';
import {isTextSection, parseTextSnapshot, resumeTextPath, textSections, type TextSnapshot} from './resume-text.ts';

export const savedPreviewPath=resumeTextPath+'/preview';

export type SavedPreviewSnapshot={
  siteId:string;
  introduction:Introduction;
  sections:TextSnapshot[];
};

export function parseSavedPreview(input:unknown):SavedPreviewSnapshot|undefined {
  if(!input||typeof input!=='object')return;
  const {siteId,introduction:rawIntro,sections:rawSections}=input as Partial<SavedPreviewSnapshot>;
  if(typeof siteId!=='string'||!uuid(siteId)||!Array.isArray(rawSections)||rawSections.length!==textSections.length)return;
  const introduction=parseIntroduction(rawIntro);
  if(!introduction||introduction.siteId!==siteId)return;
  const sections=new Map<TextSnapshot['section'],TextSnapshot>();
  for(const item of rawSections){
    if(!isTextSection(item?.section)||sections.has(item.section))return;
    const snapshot=parseTextSnapshot(item,item.section);
    if(!snapshot||snapshot.siteId!==siteId)return;
    sections.set(snapshot.section,snapshot);
  }
  return {siteId,introduction,sections:textSections.map(section=>sections.get(section)!)};
}

export function sameSavedPreview(first:SavedPreviewSnapshot,second:SavedPreviewSnapshot){
  // The parser normalizes the order and field shape of each complete collection.
  return JSON.stringify(first)===JSON.stringify(second);
}
