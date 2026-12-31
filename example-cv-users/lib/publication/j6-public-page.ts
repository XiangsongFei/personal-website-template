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
export type J6PublicPageFile={slot:'avatar';url:string}|{slot:'project';projectIndex:number;url:string;detail?:string};

const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as const;
const escape=(value:string|undefined)=>value?.replace(/[&<>"']/g,char=>entities[char as keyof typeof entities])??'';

// Both templates put the document content in the first child of body.
const historyScript=`
const page=document.body.firstElementChild;
// A history cache can restore the live document without consulting HTTP caches.
// Never reveal that copy, even when the replacement navigation fails.
const conceal=()=>{
  page.remove();
  document.title="";
  for(const tag of document.head.querySelectorAll('meta[name="description"], meta[property^="og:"], link[rel="canonical"], link[rel="alternate"]'))tag.remove();
};
let refreshing=false;
addEventListener("pagehide",()=>{
  conceal();
  refreshing=false;
});
addEventListener("pageshow",event=>{
  if(!event.persisted||refreshing)return;
  refreshing=true;
  conceal();
  document.body.textContent=document.documentElement.lang==="en"?
    "Checking this page. If it does not load, please try again.":"正在检查页面。如未能加载，请重试。";
  location.reload();
});`;

// Bind before images start loading. Keep the same layout breakpoint as the editor preview.
const responsiveScript=historyScript+`
const narrow=matchMedia("(max-width: 640px)");
const layout=()=>{page.dataset.siteLayout=narrow.matches?"mobile":"desktop";};
layout();
narrow.addEventListener("change",layout);
// The visitor Worker uses a 60 s window. Leave a gap after it for manual
// retries, then drain only observed 429s once, without a burst on tab resume.
const retryQueue=new Map();
let wake;
function scheduleRetry(){
  clearTimeout(wake);
  if(document.hidden||!retryQueue.size)return;
  const [button,at]=retryQueue.entries().next().value;
  wake=setTimeout(()=>{
    if(document.hidden||!page.isConnected)return;
    retryQueue.delete(button);
    if(button.isConnected)button.click();
    scheduleRetry();
  },Math.max(180,at-Date.now()));
}
document.addEventListener("visibilitychange",scheduleRetry);
addEventListener("pagehide",()=>{clearTimeout(wake);retryQueue.clear();});
page.addEventListener("error",event=>{
  const img=event.target;
  if(!(img instanceof HTMLImageElement))return;
  if(img.hasAttribute("data-photo-ready")){
    const initials=img.dataset.initials;
    if(initials)img.replaceWith(initials);
    else{img.parentElement.remove();page.removeAttribute("data-portrait");}
  }else if(img.parentElement?.matches('a[target="_blank"]')&&img.classList.contains('public-project-image')){
    const link=img.parentElement;
    const retry=document.createElement("button");
    retry.type="button";
    retry.textContent=document.documentElement.lang==="en"?"Image unavailable · Retry":"图片暂不可用，重试";
    const last=performance.getEntriesByName(img.currentSrc||img.src).at(-1);
    if(last?.responseStatus===429&&!img.dataset.rateRetry){
      img.dataset.rateRetry="1";
      retry.textContent=document.documentElement.lang==="en"?
        "Busy · Auto-retry in a minute or Retry now":"访问较多，约一分钟后自动重试，或手动重试";
      retryQueue.set(retry,Date.now()+65000);
      scheduleRetry();
    }
    retry.onclick=()=>{
      retryQueue.delete(retry);
      scheduleRetry();
      // A failed lazy image can retain its failed state on WebKit.
      // Recreate just this node on manual or scheduled retry.
      const copy=img.cloneNode(false);
      copy.loading="eager";
      link.replaceChild(copy,img);
      retry.replaceWith(link);
    };
    link.replaceWith(retry);
  }else img.remove();
},true);
document.addEventListener("DOMContentLoaded",()=>{
  const nav=page.querySelector("nav");
  const adjust=()=>{
    const height=nav.offsetHeight;
    const tall=height>innerHeight/3;
    nav.toggleAttribute("data-tall",tall);
    nav.toggleAttribute("data-pinned",!tall);
    page.style.setProperty("--nav-offset",(tall?0:height)+"px");
  };
  adjust();
  new ResizeObserver(adjust).observe(nav);
  addEventListener("resize",adjust);
  // Fragment focus also happens on a new language document. Only a keyboard
  // jump or the skip link should draw a ring around the entire profile.
  const profile=page.querySelector("#profile");
  // Firefox can focus a fragment without matching :focus-visible on Enter.
  const clearRing=()=>page.querySelector("[data-keyboard-nav]")?.removeAttribute("data-keyboard-nav");
  const showRing=target=>{
    clearRing();
    target.setAttribute("data-keyboard-nav","");
  };
  nav.addEventListener("keydown",event=>{
    const link=event.target.closest('a[href^="#"]');
    if(link&&event.key==="Enter")showRing(document.getElementById(link.hash.slice(1)));
  });
  page.querySelector(".public-skip").addEventListener("click",()=>showRing(profile));
  page.addEventListener("pointerdown",clearRing,true);
  page.addEventListener("blur",event=>event.target.removeAttribute("data-keyboard-nav"),true);
  const language=nav.querySelector(".public-nav-language");
  const path=language.getAttribute("href");
  const sync=()=>{
    const target=document.getElementById(location.hash.slice(1));
    const fragment=target&&target.closest("main")?location.hash:"";
    language.setAttribute("href",path+fragment);
    for(const anchor of nav.querySelectorAll('a[href^="#"]')){
      if(anchor.hash===fragment)anchor.setAttribute("aria-current","location");
      else anchor.removeAttribute("aria-current");
    }
  };
  sync();
  addEventListener("hashchange",sync);
});`;

export function j6UnavailablePage(status:404|503,locale:ContentLocale,nonce:string){
  const zh=locale==='zh';
  const title=status===404?(zh?'找不到此页面':'Page not found'):(zh?'服务暂时不可用':'Service unavailable');
  const detail=status===404?(zh?'请检查网址是否正确。':'Please check the web address.'):
    (zh?'请稍后再试。':'Please try again later.');
  return '<!doctype html><html lang="'+(zh?'zh-CN':'en')+'"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">'+
    '<title>'+status+' · '+title+'</title><style nonce="'+nonce+'">'+
    'body{margin:0;display:grid;place-items:center;min-height:100vh;font:1rem/1.6 system-ui;color:#203e32;background:#f7faf6}'+
    'main{padding:min(2rem,6vw);overflow-wrap:anywhere}strong{font:4rem Georgia,serif}h1{font-size:1.6rem}a{color:inherit}</style></head>'+
    '<body><main><strong>'+status+'</strong><h1>'+title+'</h1><p>'+detail+'</p>'+
    (zh?'<a href="/en" lang="en">English</a>':'<a href="/" lang="zh-CN">中文</a>')+'</main>'+
    '<script nonce="'+nonce+'">'+historyScript+'</script></body></html>';
}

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

function link(href:string|undefined,label:string,className?:string,context?:string){
  const accessible=context?' aria-label="'+escape(label+' · '+context)+'"':'';
  return href?'<a'+(className?' class="'+className+'"':'')+accessible+' href="'+escape(href)+'">'+escape(label)+'</a>':'';
}

function summary(value:string|undefined,locale:ContentLocale){
  const cleaned=value?.trim().replace(/\s+/g,' ')??'';
  const chars=Array.from(cleaned);
  if(chars.length<=160)return cleaned;
  const prefix=chars.slice(0,159).join('');
  // Prefer a complete sentence near the limit, then a word boundary for English.
  const end=prefix.search(/[。！？.!?](?=[^。！？.!?]*$)/u);
  const boundary=end>=119?end+1:locale==='en'?prefix.lastIndexOf(' '):-1;
  return (boundary>=120?prefix.slice(0,boundary):prefix.trimEnd())+'…';
}

// A native fragment jump should leave focus at the named reading destination.
// Negative tabindex keeps headings and sections out of sequential Tab order.
function section(id:string,heading:string,className:string,rows:string){
  return rows?'<section id="'+id+'" class="public-section '+className+'" tabindex="-1" aria-labelledby="'+id+'-title">'+
    '<h2 id="'+id+'-title">'+escape(heading)+'</h2>'+rows+'</section>':'';
}

function timeline(items:string[],heading:string,id:string,className:string){
  return section(id,heading,'public-timeline '+className,items.join(''));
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
  locale:ContentLocale,nonce:string,origin:string,noindex:boolean){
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
  const projectImages=new Map(files.flatMap(file=>file.slot==='project'?[[file.projectIndex,file] as const]:[]));
  const sectionLabel=(id:PreviewSection)=>previewSections[id][zh?0:1];
  const heading=(id:keyof typeof sectionTitleFields)=>siteText[sectionTitleFields[id]]?.trim()||sectionLabel(id);
  const contactHeading=contact.contactLabel?.trim()||sectionLabel('contact');
  const initials=escape(shared?.avatarInitials?.trim());
  const portrait=avatar?'<img data-photo-ready data-initials="'+initials+'" src="'+escape(avatar.url)+'" alt="'+escape(profile.avatarLabel?.trim()||
    text('个人头像','Portrait'))+'">':initials;

  const education=timeline((sections.education??[]).map(({translations,category})=>{
    const {title,program,period,grade,courseTitle,courseDescription,customCategoryLabel}=local(translations);
    if(!Object.values(local(translations)).some(value=>value?.trim()))return '';
    const categoryTitle=category==='custom'?customCategoryLabel:category?educationCategoryLabel(category,locale):undefined;
    const course=category==='summerSchool'?line('p',courseTitle,'public-course')+
      line('p',courseDescription,'public-course-detail'):'';
    return entry(line('h3',title?.trim()||categoryTitle)+line('p',program,'public-program')+
      (categoryTitle!==title&&title?.trim()?line('p',categoryTitle,'public-secondary'):'')+
      course,period,line('span',grade,'public-grades'));
  }),heading('education'),'education','public-education');
  const experience=timeline((sections.experience??[]).map(row=>{
    const {organization,title,period,location,description}=local(row);
    return workEntry(organization?.trim()||title,period,(organization?.trim()&&organization!==title?line('p',title,'public-subtitle'):'')+
      line('p',location,'public-secondary')+line('p',description));
  }),heading('experience'),'experience','public-work');
  const projects=timeline((sections.projects??[]).map(({translations,methods},index)=>{
    const {title,subtitle,period,description,href}=local(translations);
    const image=projectImages.get(index);
    return workEntry(title,period,line('p',subtitle,'public-subtitle')+
      (image?(image.detail?'<a target="_blank" rel="noopener noreferrer" href="'+escape(image.detail)+'" aria-label="'+text('查看高清图片','View full image')+'">':'')+'<img class="public-project-image" src="'+escape(image.url)+'" alt="'+escape(title?.trim()||text('项目图片','Project image'))+'" loading="lazy">'+(image.detail?'</a>':''):'')+
      line('p',methods[locale]?.filter(value=>value.trim()).join(' · '),'public-methods')+line('p',description)+
      link(safeHttpUrl(href),siteText.kaggleLabel?.trim()||text('项目链接','Project URL'),'public-project-link',
        title?.trim()||subtitle?.trim()||text('项目 ','Project ')+(index+1)));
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
  const hasContact=contact.availability?.trim()||email||linkedIn||github||focus||status;
  const nav=local(sections['site-text']?.navigation);
  const navigation=([['education',education],['experience',experience],['projects',projects],['skills',skills],['awards',awards],
    ['contact',hasContact]] as const).filter(([,content])=>content).map(([id])=>{
    const label=id==='contact'?contactHeading:sectionLabel(id);
    return link('#'+id,nav[id]?.trim()||label);
  }).join('');

  const title=profile.name?.trim()?name+text(' · 个人简历',' · Résumé'):name;
  const description=summary(sections.introduction?.[locale],locale);
  // The verified site root can be an exact host or a single shared-host path.
  // Keep fragment navigation and both language links within that one site.
  const path=new URL(origin).pathname;
  const root=escape(origin)+(path==='/'?'/':'');
  const english=escape(origin)+'/en';
  const canonical=zh?root:english;
  const otherLanguage=escape(zh?(path==='/'?'':path)+'/en':path);
  const metadata='<title>'+escape(title)+'</title>'+
    (noindex?'<meta name="robots" content="noindex,nofollow">':'')+
    '<link rel="canonical" href="'+canonical+'"><link rel="alternate" hreflang="zh-CN" href="'+root+'">'+
    '<link rel="alternate" hreflang="en" href="'+english+'"><link rel="alternate" hreflang="x-default" href="'+root+'">'+
    '<meta property="og:type" content="profile"><meta property="og:url" content="'+canonical+'">'+
    '<meta property="og:title" content="'+escape(title)+'">'+
    (description?'<meta name="description" content="'+escape(description)+'"><meta property="og:description" content="'+escape(description)+'">':'');

  return '<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    metadata+'<style nonce="'+nonce+'">'+previewStyles+visitorStyles+themeStyle(appearance,locale)+'</style></head><body>'+
    '<div class="public-preview" lang="'+lang+'" data-full-site data-site-layout="mobile" data-preview-palette="'+appearance.palette+
    '" data-preview-layout="'+appearance.layout+'" data-preview-font="'+appearance.font+'"'+(portrait?' data-portrait':'')+'>'+
    '<script nonce="'+nonce+'">'+responsiveScript+'</script>'+
    link('#profile',text('跳到正文','Skip to content'),'public-skip')+
    '<nav class="site-preview-nav" aria-label="'+text('网站导航','Site navigation')+'"><div class="public-canvas"><div class="public-nav">'+
    link('#profile',profile.navAboutLabel?.trim()||sectionLabel('profile'),'public-nav-home')+
    '<div class="public-nav-links">'+navigation+'</div><a class="public-nav-language" href="'+otherLanguage+'" hreflang="'+
    (zh?'en':'zh-CN')+'" lang="'+(zh?'en':'zh-CN')+'">'+(zh?'English':'中文')+'</a><span class="public-nav-divider" aria-hidden="true"></span></div></div></nav>'+
    '<main class="site-preview-page public-canvas"><header class="public-hero" id="profile" tabindex="-1"><div class="public-hero-copy"><h1>'+escape(name)+'</h1>'+
    line('p',sections.introduction?.[locale],'public-intro')+'<div class="public-actions">'+
    link(email,profile.emailActionLabel?.trim()||text('联系我','Get in touch'),'public-action')+
    link(linkedIn,sections.links?.shared.linkedInLabel?.trim()||'LinkedIn','public-action')+
    link(github,sections.links?.shared.githubLabel?.trim()||'GitHub','public-action')+'</div>'+
    (shared?.graduationValue?.trim()?'<div class="public-graduation">'+line('span',profile.graduationLabel||text('毕业时间','Graduation'))+
      line('b',shared.graduationValue)+'</div>':'')+'</div>'+
    (portrait?'<div class="public-portrait">'+portrait+'</div>':'')+'</header>'+
    education+experience+projects+section('skills',heading('skills'),'public-skills',
      skills?'<div class="public-skill-grid">'+skills+'</div>':'')+awards+
    (hasContact||shared?.footerName||shared?.copyright?'<footer class="public-contact" id="contact"'+
    (hasContact?' role="group" tabindex="-1" aria-labelledby="contact-title"><p class="public-contact-label" id="contact-title">'+
      escape(contactHeading)+'</p>':'>')+line('h2',contact.availability)+
    (email||linkedIn||github?'<dl class="public-contact-links">'+
      (email?'<div><dt>'+escape(sections.links?.shared.emailLabel?.trim()||text('邮箱','Email'))+'</dt><dd>'+
        link(email,publicEmail??'')+'</dd></div>':'')+
      (linkedIn?'<div><dt>'+escape(local(sections.links?.translations).linkedInLabel?.trim()||'LinkedIn')+'</dt><dd>'+
        link(linkedIn,sections.links?.shared.linkedInDisplayName?.trim()||'LinkedIn')+'</dd></div>':'')+
      (github?'<div><dt>GitHub</dt><dd>'+link(github,sections.links?.shared.githubLabel?.trim()||'GitHub')+'</dd></div>':'')+'</dl>':'')+
    (focus||status?'<div class="public-contact-extension">'+(focus?'<div>'+
      line('h3',profile.contactFocusHeading||text('职业关注方向','Career interests'))+focus+'</div>':'')+
      (status?'<div>'+line('h3',profile.contactStatusHeading||text('当前状态','Current status'))+status+'</div>':'')+'</div>':'')+
    (shared?.footerName||shared?.copyright?'<div class="public-footer-meta">'+line('span',shared.footerName)+
      line('span',shared.copyright)+'</div>':'')+'</footer>':'')+'</main></div></body></html>';
}
