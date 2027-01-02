import {sections,itemFields,type Lang,type CompanyDoc} from './model.ts';
import {eligibleText,translationPair} from './translation-fields.ts';

const panels:Record<string,string[]>={
 identity:['name','tagline'],intro:['introduction','industry','location','history'],
 business:['business','strengths','credentials'],team:['culture','office'],contact:['join'],
};
export type TranslationRange='section'|'page'|'site';
export type Selection={field:string;item:string|null;text:string;before:string;title:string};

export function selection(doc:CompanyDoc,saved:CompanyDoc,panel:string,source:Lang,range:TranslationRange){
 const list:Selection[]=[];
 const target=source==='zh'?'en':'zh';
 function add(field:string,item:string|null,title:string){
   const live=translationPair(doc,item,field),base=translationPair(saved,item,field);
   if(!live||!base||live[target]!==''||base[target]!==''||!eligibleText(live[source],field))return;
   list.push({field,item,text:live[source],before:base[source],title});
 }
 for(const [group,fields] of Object.entries(panels)){
   if(range==='section'&&group!==panel)continue;
   for(const key of fields)add(key,null,sections[key as keyof typeof sections][source==='zh'?0:1]);
 }
 if(range!=='page')for(const row of doc.items){
   if(!row.visible||range==='section'&&row.type!==panel)continue;
   for(const key of Object.keys(itemFields) as (keyof typeof itemFields)[]){
     add(key,row.id,(row[source].name||row.type)+' · '+itemFields[key][source==='zh'?0:1]);
   }
 }
 return list;
}
export function place(doc:CompanyDoc,key:Pick<Selection,'item'|'field'|'text'>,source:Lang,value:string,expected=''){
 const {item,field,text}=key,target=source==='zh'?'en':'zh';
 const current=translationPair(doc,item,field);
 if(!current||current[source]!==text||current[target]!==expected)throw Error('STALE');
 if(item)return {...doc,items:doc.items.map(row=>row.id===item?{...row,[target]:{...row[target],[field]:value}}:row)};
 return {...doc,[target]:{...doc[target],[field]:value}};
}

// Snapshot the exact source, not its position in a reorderable list.
// A field edited after selection has to be explicitly selected again.
export const choiceKey=(r:Selection)=>JSON.stringify([r.item,r.field,r.text,r.before]);
export function chosenFields(rows:Selection[],keys:readonly string[]){
 const allowed=new Set(keys);
 return rows.filter(row=>allowed.has(choiceKey(row)));
}
export function explicitSource(doc:CompanyDoc,saved:CompanyDoc,field:string,item:string|null,lang:Lang){
 const target=lang==='zh'?'en':'zh';
 const live=translationPair(doc,item,field),base=translationPair(saved,item,field);
 if(live&&base&&live[target]===''&&base[target]===''&&eligibleText(live[lang],field))return live[lang];
}
