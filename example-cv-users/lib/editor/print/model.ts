import {emptyDraft, type ContentLocale, type LocalDraft} from '../draft';
import {applyTextContent} from '../resume-text';
import {introductionText} from '../introduction-dto';
import {parseSavedPreview} from '../saved-preview';
import {educationDisplay,projectDisplay,safeHttpUrl} from '../records';
import {safePublicEmail} from '../site-links';
import type {PreviewAppearance} from '../preview-appearance.ts';

export const channels=['email','linkedin','github'] as const;
export type Channel=typeof channels[number];
function addressesFor(links:LocalDraft['links'],l:ContentLocale){
  const email=safePublicEmail(links.shared.email);
  return {
    email:email?'mailto:'+email:undefined,
    linkedin:safeHttpUrl(links.translations[l]?.linkedInHref),
    github:safeHttpUrl(links.shared.github),
  };
}
export function printContacts(value:unknown,l:ContentLocale){
  const snapshot=parseSavedPreview(value);
  const links=snapshot?.sections.find(part=>part.section==='links');
  if(!links)throw Error('PREVIEW_INCOMPLETE');
  return addressesFor(applyTextContent(emptyDraft,'links',links.content).links,l);
}

export type PrintOptions = {
  language: ContentLocale;
  hidden: PreviewAppearance['hidden'];
  contacts: readonly Channel[];
};
type Section = PrintOptions['hidden'][number];
type Entry = {pictureSlot?:string; section: Section; title?: string; date?: string; meta?: string; body?: string; href?:string};
type Line = string | undefined | null;
const join = (...parts: Line[]) => parts.filter(p => p?.trim()).join(' · ');

export function printModel(value: unknown, {language:l,hidden,contacts}:PrintOptions) {
  const snapshot=parseSavedPreview(value);
  if(!snapshot) throw Error('PREVIEW_INCOMPLETE');
  let draft=emptyDraft;
  for(const part of snapshot.sections)draft=applyTextContent(draft,part.section,part.content);

  const rows:Entry[]=[];
  function add(section:Section,entry:Omit<Entry,'section'>){
    if(hidden.includes(section)||!join(entry.title,entry.meta,entry.body,entry.date,entry.href))return;
    rows.push({section,...entry});
  }
  add('introduction',{body:introductionText(snapshot.introduction)[l]});
  for(const item of draft.experience){
    const x=item.translations[l];
    if(x)add('experience',{title:join(x.title,x.organization),date:x.period,meta:x.location??'',body:x.description});
  }
  for(const item of draft.projects){
    const x=projectDisplay(item,l);
    add('projects',{pictureSlot:'project:'+item.clientId.slice(6),title:x.title,date:x.period,meta:join(x.subtitle,...x.methods.map(m=>m.value)),body:x.description,href:x.href});
  }
  for(const item of draft.education){
    const x=educationDisplay(item,l);
    if(Object.values(item.translations[l]??{}).some(text=>text?.trim()))
      add('education',{title:x.title,date:x.period,meta:join(x.categoryTitle !== x.title ? x.categoryTitle : undefined,x.program,x.grade,x.courseTitle),body:x.courseDescription});
  }
  for(const item of draft.skills){
    const x=item.translations[l];
    if(x)add('skills',{title:x.title,body:x.items});
  }
  for(const item of draft.awards){
    const x=item.translations[l];
    if(x)add('awards',{title:x.name,date:x.year});
  }
  const visible=addressesFor(draft.links,l);
  const addresses=channels.filter(key=>contacts.includes(key)).map(key=>visible[key])
    .filter((a):a is string=>!!a);
  const name=draft.profile.translations[l].name.trim();
  if(!rows.length&&!name&&!addresses.length)throw Error('EMPTY_RESUME');
  return {name,addresses,rows};
}
