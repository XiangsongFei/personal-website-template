import {emptyDraft, type ContentLocale} from '../draft.ts';
import {applyTextContent} from '../resume-text.ts';
import {introductionText} from '../introduction-dto.ts';
import {parseSavedPreview} from '../saved-preview.ts';
import {educationDisplay,projectDisplay,safeHttpUrl} from '../records.ts';
import {safePublicEmail} from '../site-links.ts';
import type {PreviewAppearance} from '../preview-appearance.ts';

export type PrintOptions = {
  language: ContentLocale;
  hidden: PreviewAppearance['hidden'];
  contacts: boolean;
};
type Section = PrintOptions['hidden'][number];
type Entry = {section: Section; title?: string; date?: string; meta?: string; body?: string; href?:string};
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
    add('projects',{title:x.title,date:x.period,meta:join(x.subtitle,...x.methods.map(m=>m.value)),body:x.description,href:x.href});
  }
  for(const item of draft.education){
    const x=educationDisplay(item,l);
    if(Object.values(item.translations[l]??{}).some(text=>text?.trim()))
      add('education',{title:x.title,date:x.period,meta:join(x.program,x.grade,x.courseTitle),body:x.courseDescription});
  }
  for(const item of draft.skills){
    const x=item.translations[l];
    if(x)add('skills',{title:x.title,body:x.items});
  }
  for(const item of draft.awards){
    const x=item.translations[l];
    if(x)add('awards',{title:x.name,date:x.year});
  }
  const links=draft.links;
  const email=safePublicEmail(links.shared.email);
  const addresses=contacts?[email?'mailto:'+email:undefined,safeHttpUrl(links.translations[l]?.linkedInHref),safeHttpUrl(links.shared.github)]
    .filter((a):a is string=>!!a):[];
  const name=draft.profile.translations[l].name.trim();
  if(!rows.length&&!name&&!addresses.length)throw Error('EMPTY_RESUME');
  return {name,addresses,rows};
}
