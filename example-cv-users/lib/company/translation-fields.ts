import { sections, type CompanyDoc, type Lang } from './model.ts';
import { bytes, maxInputBytes } from '../ai/contract.ts';
import { hasAssistantDirective } from '../ai/translation-safety.ts';

export type Pair = Record<Lang, string>;
export function translationPair(doc:CompanyDoc,item:string|null,field:string):Pair|undefined {
  if(item===null){
    if(!Object.hasOwn(sections,field)||['team','contact','founded'].includes(field))return;
    const k=field as keyof typeof sections;
    return {zh:doc.zh[k],en:doc.en[k]};
  }
  const row=doc.items.find(x=>x.id===item);
  if(!row||!(row.type==='product'?['name','intro','detail']:['name','intro','background','need','solution','outcome']).includes(field))return;
  const k=field as keyof typeof row.zh;
  return {zh:row.zh[k],en:row.en[k]};
}
export const fieldLimit=(field:string)=>field==='tagline'?240:['name','industry','location'].includes(field)?120:1800;

export function eligibleText(text:string,field:string){
  if(typeof text!=='string'||!text.trim()||text.length>fieldLimit(field)||bytes(text)>maxInputBytes||
    fieldLimit(field)<=240&&/[\n\r]/.test(text)||hasAssistantDirective(text))return false;
  const s=text.normalize('NFKC').replace(/(?<!\d)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/gu,' date ');
  // No attachments, URLs, contact handles or phone-like sequences, even in prose.
  return !/[@<>]|(?:https?|mailto|tel|data|blob):|www\.|[\p{L}\d-]+\.[a-z]{2,}\b|(?:\d[ ().+-]*){7}|微信|手机号|身份证|\b(?:wechat|whatsapp|linkedin)\b/iu.test(s);
}

export async function digestText(value:string){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
}
