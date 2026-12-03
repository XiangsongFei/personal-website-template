/// <reference types="vite/client" />

import previewStyles from '../../app/_components/public-preview.css?inline';
import visitorStyles from './j6-public-page.css?inline';
import type {ContentLocale} from '../editor/draft';
import {customPreviewTheme,defaultPreviewAppearance,previewFontStacks,type PreviewAppearance} from '../editor/preview-appearance';
import {publicEmailMailto} from '../editor/preview-links';
import {educationCategoryLabel,safeHttpUrl,type EducationCategory} from '../editor/records';
import {previewSections,sectionTitleFields,type PreviewSection} from '../editor/site-text';

type Fields=Readonly<Record<string,string|undefined>>;
type Translations=Readonly<Partial<Record<ContentLocale,Fields>>>;
type Translated={translations:Translations};
type Profile=Translated&{shared:Fields};
type PublicSections=Partial<{
  profile:Profile;
  introduction:Partial<Record<ContentLocale,string>>;
  education:(Translated&{category:EducationCategory|null})[];
  experience:Translations[];
  projects:(Translated&{methods:Partial<Record<ContentLocale,string[]>>})[];
  skills:Translations[];
  awards:Translations[];
  contact:Translated&{focus:Translations[];status:Translated[]};
  links:Profile;
  'site-text':Translated&{navigation:Translations};
}>;
export type J6PublicPageFile={slot:'avatar';url:string}|{slot:'project';projectIndex:number;url:string};

const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as const;
const escape=(value:string|undefined)=>value?.replace(/[&<>"']/g,char=>entities[char as keyof typeof entities])??'';

// Select the existing preview's narrow layout at the same breakpoint.
const responsiveScript='const narrow=matchMedia("(max-width: 640px)");const page=document.body.firstElementChild;'+
  'const layout=()=>{page.dataset.siteLayout=narrow.matches?"mobile":"desktop";};layout();narrow.addEventListener("change",layout);';

function themeStyle(appearance:PreviewAppearance,locale:ContentLocale){
  const theme=appearance.palette==='custom'?customPreviewTheme(appearance.customColors):undefined;
  const fonts=appearance.font==='custom'?previewFontStacks(appearance.customFonts,locale):undefined;
  return '.public-preview {'+(theme?
    '--preview-custom-background:'+theme.background+';--preview-custom-accent:'+theme.accentText+
    ';--preview-custom-ink:'+theme.text+';--preview-custom-muted:'+theme.secondary+';':'')+(fonts?
    '--preview-body-font:'+fonts.body+';--preview-heading-font:'+fonts.heading+';':'')+'}';
}

function line(tag:string,value?:string,className?:string){
  return value?.trim()?'<'+tag+(className?' class="'+className+'"':'')+'>'+escape(value)+'</'+tag+'>':'';
}

function link(href:string|undefined,label:string,className?:string){
  return href?'<a'+(className?' class="'+className+'"':'')+' href="'+escape(href)+'">'+escape(label)+'</a>':'';
}

function timeline(items:string[],heading:string,id:string,className:string){
  const rows=items.join('');
  return rows?'<section id="'+id+'" class="public-section public-timeline '+className+'"><h2>'+
    escape(heading)+'</h2>'+rows+'</section>':'';
}

function entry(copy:string,period?:string,details=''){
  if(!copy&&!period?.trim()&&!details)return '';
  return '<article><div class="public-entry-copy">'+copy+'</div><div class="public-date">'+
    line('b',period)+details+'</div></article>';
}

function workEntry(title:string|undefined,period:string|undefined,copy:string){
  return entry(line('h3',title)+line('b',period,'public-mobile-date')+copy,period);
}

function list(rows:Translations[]|undefined,locale:ContentLocale,className:string){
  const items=rows?.map(row=>{
    const content=line('p',row[locale]?.title)+line('span',row[locale]?.detail);
    return content?'<div>'+content+'</div>':'';
  }).join('');
  return items?'<div class="'+className+'">'+items+'</div>':'';
}

export function j6PublicPage(sections:PublicSections,files:J6PublicPageFile[],savedAppearance:PreviewAppearance|null,
  locale:ContentLocale,nonce:string){
  const appearance=savedAppearance??defaultPreviewAppearance;
  const zh=locale==='zh';
  const lang=zh?'zh-CN':'en';
  const text=(cn:string,en:string)=>zh?cn:en;
  const local=(translations:Translations|undefined):Fields=>translations?.[locale]??{};
  const profile=local(sections.profile?.translations),shared=sections.profile?.shared;
  const contact=local(sections.contact?.translations);
  const siteText=local(sections['site-text']?.translations);
  const name=profile.name?.trim()||text('个人简历','Résumé');
  const publicEmail=sections.links?.shared.email;
  const email=publicEmailMailto(publicEmail);
  const linkedIn=safeHttpUrl(local(sections.links?.translations).linkedInHref);
  const github=safeHttpUrl(sections.links?.shared.github);
  const avatar=files.find(file=>file.slot==='avatar');
  const projectImages=new Map(files.flatMap(file=>file.slot==='project'?[[file.projectIndex,file.url] as const]:[]));
  const sectionLabel=(id:PreviewSection)=>previewSections[id][zh?0:1];
  const heading=(id:keyof typeof sectionTitleFields)=>siteText[sectionTitleFields[id]]?.trim()||sectionLabel(id);
  const contactHeading=contact.contactLabel?.trim()||sectionLabel('contact');
  const portrait=avatar?'<img data-photo-ready src="'+escape(avatar.url)+'" alt="'+escape(profile.avatarLabel?.trim()||
    text('个人头像','Portrait'))+'">':escape(shared?.avatarInitials);

  const education=timeline((sections.education??[]).map(({translations,category})=>{
    const {title,program,period,grade,courseTitle,courseDescription,customCategoryLabel}=local(translations);
    const categoryTitle=category==='custom'?customCategoryLabel:category?educationCategoryLabel(category,locale):undefined;
    const course=category==='summerSchool'?line('p',courseTitle,'public-course')+
      line('p',courseDescription,'public-course-detail'):'';
    return entry(line('h3',title||categoryTitle)+line('p',program,'public-program')+
      (categoryTitle!==title&&title?line('p',categoryTitle,'public-secondary'):'')+
      course,period,line('span',grade,'public-grades'));
  }),heading('education'),'education','public-education');
  const experience=timeline((sections.experience??[]).map(row=>{
    const {organization,title,period,location,description}=local(row);
    return workEntry(organization||title,period,(organization&&organization!==title?line('p',title,'public-subtitle'):'')+
      line('p',location,'public-secondary')+line('p',description));
  }),heading('experience'),'experience','public-work');
  const projects=timeline((sections.projects??[]).map(({translations,methods},index)=>{
    const {title,subtitle,period,description,href}=local(translations);
    const image=projectImages.get(index);
    return workEntry(title,period,line('p',subtitle,'public-subtitle')+
      (image?'<img class="public-project-image" src="'+escape(image)+'" alt="'+escape(title||text('项目图片','Project image'))+'" loading="lazy">':'')+
      line('p',methods[locale]?.join(' · '),'public-methods')+line('p',description)+
      link(safeHttpUrl(href),siteText.kaggleLabel?.trim()||text('项目链接','Project URL'),'public-project-link'));
  }),heading('projects'),'projects','public-work public-projects');
  const skills=(sections.skills??[]).map(row=>{
    const {title,items}=local(row);
    return title?.trim()||items?.trim()?'<div>'+line('h3',title)+line('p',items)+'</div>':'';
  }).join('');
  const awards=timeline((sections.awards??[]).map(row=>{
    const {name,year}=local(row);
    return entry(line('h3',name),year);
  }),heading('awards'),'awards','public-awards');
  const focus=list(sections.contact?.focus,locale,'public-focus-list');
  const status=list(sections.contact?.status.map(item=>item.translations),locale,'public-status-list');
  const nav=local(sections['site-text']?.navigation);
  const navigation=([['education',education],['experience',experience],['projects',projects],['skills',skills],['awards',awards],
    ['contact',contactHeading]] as const).filter(([,content])=>content).map(([id])=>{
    const label=id==='contact'?contactHeading:sectionLabel(id);
    return link('#'+id,nav[id]?.trim()||label);
  }).join('');

  return '<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+escape(name)+'</title><style nonce="'+nonce+'">'+previewStyles+visitorStyles+themeStyle(appearance,locale)+'</style></head><body>'+
    '<div class="public-preview" lang="'+lang+'" data-full-site data-site-layout="mobile" data-preview-palette="'+appearance.palette+
    '" data-preview-layout="'+appearance.layout+'" data-preview-font="'+appearance.font+'"'+(portrait?' data-portrait':'')+'>'+
    '<script nonce="'+nonce+'">'+responsiveScript+'</script>'+
    '<nav class="site-preview-nav" aria-label="'+text('网站导航','Site navigation')+'"><div class="public-canvas"><div class="public-nav">'+
    link('#profile',profile.navAboutLabel?.trim()||sectionLabel('profile'),'public-nav-home')+
    '<div class="public-nav-links">'+navigation+'</div><a class="public-nav-language" href="'+(zh?'/en':'/')+'" hreflang="'+
    (zh?'en':'zh-CN')+'" lang="'+(zh?'en':'zh-CN')+'">'+(zh?'English':'中文')+'</a><span class="public-nav-divider" aria-hidden="true"></span></div></div></nav>'+
    '<main class="site-preview-page public-canvas"><header class="public-hero" id="profile"><div class="public-hero-copy"><h1>'+escape(name)+'</h1>'+
    line('p',sections.introduction?.[locale],'public-intro')+'<div class="public-actions">'+
    link(email,profile.emailActionLabel?.trim()||text('联系我','Get in touch'),'public-action')+
    link(linkedIn,sections.links?.shared.linkedInLabel?.trim()||'LinkedIn','public-action')+
    link(github,sections.links?.shared.githubLabel?.trim()||'GitHub','public-action')+'</div>'+
    (shared?.graduationValue?.trim()?'<div class="public-graduation">'+line('span',profile.graduationLabel||text('毕业时间','Graduation'))+
      line('b',shared.graduationValue)+'</div>':'')+'</div>'+
    (portrait?'<div class="public-portrait">'+portrait+'</div>':'')+'</header>'+
    education+experience+projects+(skills?'<section class="public-section public-skills" id="skills"><h2>'+escape(heading('skills'))+
      '</h2><div class="public-skill-grid">'+skills+'</div></section>':'')+awards+
    '<footer class="public-contact" id="contact"><p class="public-contact-label">'+escape(contactHeading)+'</p>'+line('h2',contact.availability)+
    (email||linkedIn?'<dl class="public-contact-links">'+
      (email?'<div><dt>'+escape(sections.links?.shared.emailLabel||text('邮箱','Email'))+'</dt><dd>'+
        link(email,publicEmail??'')+'</dd></div>':'')+
      (linkedIn?'<div><dt>'+escape(local(sections.links?.translations).linkedInLabel||'LinkedIn')+'</dt><dd>'+
        link(linkedIn,sections.links?.shared.linkedInDisplayName?.trim()||'LinkedIn')+'</dd></div>':'')+'</dl>':'')+
    (focus||status?'<div class="public-contact-extension">'+(focus?'<div>'+
      line('h3',profile.contactFocusHeading||text('职业关注方向','Career interests'))+focus+'</div>':'')+
      (status?'<div>'+line('h3',profile.contactStatusHeading||text('当前状态','Current status'))+status+'</div>':'')+'</div>':'')+
    (shared?.footerName||shared?.copyright?'<div class="public-footer-meta">'+line('span',shared.footerName)+
      line('span',shared.copyright)+'</div>':'')+'</footer></main></div></body></html>';
}
