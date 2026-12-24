import {sectionTitleField} from '../../lib/editor/site-text.ts';
import assert from 'node:assert/strict';
import {parseSavedPreview} from '../../lib/editor/saved-preview.ts';
import {optionalPreviewSections} from '../../lib/editor/preview-appearance.ts';

const locales=['zh','en'];
const fields=(source,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(source,key)).map(key=>[key,source[key]]));
const translated=(source,keys)=>Object.fromEntries(locales.map(locale=>[locale,fields(source[locale]??{},keys)]));
const rows=(entries,keys)=>entries.map(row=>translated(row.translations,keys));

const sections={
  profile:content=>({
    shared:fields(content.shared,['graduationValue','avatarInitials','footerName','copyright']),
    translations:translated(content.translations,['name','navAboutLabel','graduationLabel','emailActionLabel','avatarLabel',
      'contactFocusHeading','contactStatusHeading']),
  }),
  contact:content=>({
    translations:translated(content.translations,['contactLabel','availability']),
    focus:rows(content.focus,['title','detail']),
    status:content.status.map(row=>({statusType:row.statusType,translations:translated(row.translations,['title','detail'])})),
  }),
  links:content=>({
    shared:fields(content.shared,['emailLabel','githubLabel','linkedInDisplayName','linkedInLabel','email','github']),
    translations:translated(content.translations,['linkedInLabel','linkedInHref']),
  }),
  education:content=>content.entries.map(row=>({category:row.category,translations:translated(row.translations,
    ['title','program','period','grade',...(row.category==='summerSchool'?['courseTitle','courseDescription']:[]),
      ...(row.category==='custom'?['customCategoryLabel']:[])])})),
  experience:content=>rows(content.entries,['organization','title','period','description','location']),
  projects:content=>content.entries.map(row=>({
    translations:translated(row.translations,['title','subtitle','period','description','href']),
    methods:Object.fromEntries(locales.map(locale=>[locale,row.methods[locale].map(method=>method.value)])),
  })),
  skills:content=>rows(content.entries,['title','items']),
  awards:content=>rows(content.entries,['name','year']),
  'site-text':content=>({
    navigation:translated(content.navigation,['experience','projects','skills','awards','contact']),
    translations:translated(content.translations,['educationLabel','experienceLabel','projectHeading','skillsLabel',
      'honorsLabel','kaggleLabel','portfolioLabel','updatedAtLabel']),
  }),
};

// Offline J6 projection draft. The future caller must obtain the saved text
// and appearance from a single authorized, immutable publication snapshot.
/** @param {{saved:unknown,hidden?:readonly (typeof optionalPreviewSections[number])[]}} input */
export function projectJ6PublishedText({saved,hidden=[]}){
  assert.ok(Array.isArray(hidden)&&hidden.every(section=>optionalPreviewSections.includes(section)),
    'J6_PUBLIC_HIDDEN_SECTIONS');
  const snapshot=parseSavedPreview(saved);
  assert.ok(snapshot,'J6_PUBLIC_SNAPSHOT');
  const output={};
  if(!hidden.includes('introduction')){
    const text=snapshot.introduction.record?.translations??{};
    output.introduction=Object.fromEntries(locales.map(locale=>[locale,text[locale]??'']));
  }
  for(const {section,content} of snapshot.sections){
    if(!hidden.includes(section))output[section]=sections[section](content);
  }
  // Some private section labels are stored outside their own section.
  // Remove them from both JSON and HTML projections, including old snapshots.
  const included=section=>snapshot.sections.some(row=>row.section===section&&row.revision>0);
  for(const locale of locales){
    const profile=output.profile.translations[locale];
    const nav=output['site-text'].navigation[locale];
    const labels=output['site-text'].translations[locale];
    if(!included('contact')){
      delete profile.contactFocusHeading;
      delete profile.contactStatusHeading;
      delete nav.contact;
    }
    if(!included('links'))delete profile.emailActionLabel;
    for(const section of hidden){
      const heading=sectionTitleField(section);
      if(heading)delete labels[heading];
      if(section==='projects')delete labels.kaggleLabel;
      delete nav[section];
    }
  }
  return output;
}
