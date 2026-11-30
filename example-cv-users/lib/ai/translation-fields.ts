import {profileLocalized} from '../editor/draft.ts';

export type TranslationFormat='title'|'name'|'role'|'degree'|'technical'|'ui'|'short';
type TranslationField={format?:TranslationFormat;maxLength:number;record:'none'|'entry'|'introduction'|'focus'|'status'};
const field=(record:TranslationField['record'],format?:TranslationFormat,maxLength=format?500:4000):TranslationField=>
  ({record,format,maxLength});

export const translationFields={
  profile:{
    name:field('none','name',profileLocalized.name[2]),
    navAboutLabel:field('none','ui',profileLocalized.navAboutLabel[2]),
    graduationLabel:field('none','ui',profileLocalized.graduationLabel[2]),
    emailActionLabel:field('none','ui',profileLocalized.emailActionLabel[2]),
    avatarLabel:field('none','short',profileLocalized.avatarLabel[2]),
    contactFocusHeading:field('none','ui',profileLocalized.contactFocusHeading[2]),
    contactStatusHeading:field('none','ui',profileLocalized.contactStatusHeading[2]),
  },
  introduction:{description:field('introduction')},
  education:{
    title:field('entry','degree'),program:field('entry','degree'),courseTitle:field('entry','degree'),
    courseDescription:field('entry'),customCategoryLabel:field('entry','short'),
  },
  experience:{
    organization:field('entry','name'),title:field('entry','role'),location:field('entry','name'),description:field('entry'),
  },
  projects:{title:field('entry','title'),subtitle:field('entry','short'),description:field('entry')},
  skills:{title:field('entry','technical'),items:field('entry')},
  awards:{name:field('entry','name',4000)},
  contact:{
    contactLabel:field('none','ui'),availability:field('none'),
    'focus.title':field('focus','short'),'focus.detail':field('focus'),
    'status.title':field('status','short'),'status.detail':field('status'),
  },
  links:{linkedInLabel:field('none','ui',200)},
  'site-text':{
    educationLabel:field('none','ui',200),experienceLabel:field('none','ui',200),projectHeading:field('none','ui',200),
    skillsLabel:field('none','ui',200),honorsLabel:field('none','ui',200),kaggleLabel:field('none','ui',200),
    portfolioLabel:field('none','ui',200),updatedAtLabel:field('none','ui',200),
    'nav:experience':field('none','ui',200),'nav:projects':field('none','ui',200),'nav:skills':field('none','ui',200),
    'nav:awards':field('none','ui',200),'nav:contact':field('none','ui',200),
  },
} as const satisfies Record<string,Record<string,TranslationField>>;
export type TranslationSection=keyof typeof translationFields;
export const translationSections=Object.keys(translationFields) as TranslationSection[];
export function translationField(section:unknown,key:unknown):TranslationField|undefined{
  if(typeof section!=='string'||!Object.hasOwn(translationFields,section)||typeof key!=='string')return;
  const fields=translationFields[section as TranslationSection] as Record<string,TranslationField>;
  if(Object.hasOwn(fields,key))return fields[key];
}
