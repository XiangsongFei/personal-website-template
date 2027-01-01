import {companyHtml} from '../../../../lib/company/template';
import type {CompanyDoc,Lang,Field,ItemCopy} from '../../../../lib/company/model';

type Options=Parameters<typeof companyHtml>[1];
const samples={
  name:['林间设计工作室','Grove Design Studio'],
  tagline:['让日常空间更好用','Making everyday spaces work better'],
  introduction:['我们为社区和小型商铺设计空间，从现场调研到方案落地，与使用者一起打磨每个细节。','We design spaces for local shops and communities, working with the people who use them from the first visit to the final details.'],
  business:['提供空间规划、导视设计与改造咨询。','Space planning, wayfinding design and renovation consulting.'],
  strengths:['通过现场观察和小范围试用，逐步改进方案。','We refine each proposal through observation and small trials.'],
  culture:['设计师与项目团队每周一起复盘现场反馈。','Our designers and project team review field notes together each week.']
} as const satisfies Partial<Record<Field,readonly[string,string]>>;

export function fieldExample(key:Field,lang:Lang){
  return Object.hasOwn(samples,key)?samples[key as keyof typeof samples][lang==='zh'?0:1]:undefined;
}

// A separate, non-persistable view. The actual draft, saved view and publishing
// checks always use the original records. Never generate a grant, link or contact.
export function examplePreview(draft:CompanyDoc,options:Options){
  const {lang}=options;
  const en=lang==='en';
  const copy={...draft[lang]};
  const tips=new Map<string,string>();
  const mark=(text:string)=>{
    const token='example-'+crypto.randomUUID();
    tips.set(token,text);
    return token;
  };
  for(const key of Object.keys(samples) as (keyof typeof samples)[]){
    if(!copy[key].trim())copy[key]=mark(samples[key][en?1:0]);
  }
  const items=draft.items.map(item=>{
    if(!item.visible)return item;
    const text:ItemCopy={...item[lang]};
    if(!text.name.trim())text.name=mark(item.type==='case'?
      (en?'A neighborhood reading room':'社区阅读空间改造'):(en?'Space planning':'空间规划服务'));
    if(!text.intro.trim())text.intro=mark(item.type==='case'?
      (en?'A quieter layout for reading and small gatherings.':'重新划分阅读区和交流区，减少相互干扰。'):
      (en?'From a site visit to a practical layout.':'从场地踏勘到平面布局，提供适合日常使用的方案。'));
    return {...item,[lang]:text};
  });
  const raw=companyHtml({...draft,[lang]:copy,items},options);
  if(!tips.size)return raw;
  // Mark only generated text nodes. Input supplied by the company is escaped
  // by the same renderer as the saved preview and is never interpreted as HTML.
  const doc=new DOMParser().parseFromString(raw,'text/html');
  const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT);
  const nodes:Node[]=[];
  while(walker.nextNode())nodes.push(walker.currentNode);
  for(const node of nodes){
    const source=node.textContent??'';
    if(!source.includes('example-'))continue;
    const parts=source.split(/(example-[0-9a-f-]{36})/g);
    if(!parts.some(part=>tips.has(part)))continue;
    const replacement=doc.createDocumentFragment();
    for(const part of parts){
      const tip=tips.get(part);
      if(!tip){replacement.append(part);continue;}
      const span=doc.createElement('span');
      span.dataset.example='true';
      span.style.color='#969e99';
      span.textContent=tip;
      replacement.append(span);
    }
    node.parentNode?.replaceChild(replacement,node);
  }
  for(const image of doc.images)image.alt=tips.get(image.alt)??image.alt;
  doc.title=tips.get(doc.title)??doc.title;
  return '<!doctype html>'+doc.documentElement.outerHTML;
}
