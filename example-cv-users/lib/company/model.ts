// All structured entries use stable IDs across locales, reorder and revisions.
export const sections = {
  name:['企业名称','Company name'], tagline:['品牌标语','Tagline'], introduction:['企业简介','About us'],
  founded:['成立时间','Founded'], location:['所在地','Location'], industry:['行业','Industry'],
  history:['发展历程','Milestones'], business:['主营业务','Business'], strengths:['核心优势','Strengths'],
  culture:['企业文化','Culture'], credentials:['荣誉与资质','Awards and credentials'],
  team:['团队介绍','Team'], office:['办公环境','Our office'], contact:['公开联系方式','Business contact'], join:['加入我们','Join us']
} as const;
export type Field=keyof typeof sections;
export type Lang='zh'|'en';
export type Copy=Record<Field,string>;
export const itemFields={name:['名称','Name'],intro:['简介','Overview'],detail:['详情','Details'],
  background:['项目背景','Background'],need:['需求','Need'],solution:['解决方案','Solution'],outcome:['成果','Results']} as const;
export type ItemCopy=Record<keyof typeof itemFields,string>;
export type Item={id:string;type:'product'|'case';visible:boolean;image:string;link:string;related:string;zh:ItemCopy;en:ItemCopy};
export type Template='business'|'studio'|'careers';
export type CompanyDoc={template:Template;zh:Copy;en:Copy;logo:string;cover:string;office:string;teamImage?:string;items:Item[]};
export const itemKinds={product:['产品与服务','Products and services'],case:['客户案例','Case studies']} as const;
const empty=<T extends string>(keys:Record<T,unknown>)=>Object.fromEntries(Object.keys(keys).map(k=>[k,''])) as Record<T,string>;
export const emptyCompany=():CompanyDoc=>({template:'business',zh:empty(sections),en:empty(sections),logo:'',cover:'',office:'',items:[]});
export const newItem=(type:Item['type']):Item=>({id:crypto.randomUUID(),type,visible:true,image:'',link:'',related:'',zh:empty(itemFields),en:empty(itemFields)});
export type ImageKey='logo'|'cover'|'office'|string;
export function slots(doc:CompanyDoc){
  return new Map<string,string>([['logo',doc.logo],['cover',doc.cover],['office',doc.office],['teamImage',doc.teamImage??''],
    ...doc.items.filter(x=>x.visible).map(x=>[x.id,x.image] as [string,string])].filter((x):x is [string,string]=>!!x[1]));
}
export const matchId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(v);
export function external(v:string){
  if(!v||v.length>600||!/^(?:https:\/\/)[a-z0-9][a-z\d.-]*\.[a-z]{2,}(?:[/?#]|$)/iu.test(v))return '';
  try{
    const u=new URL(v);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:'';
  }catch(error){if(error instanceof TypeError)return '';throw error;}
}
export function validCompany(doc:CompanyDoc):boolean{
  const keys=(x:object,names:string[])=>!!x&&!Array.isArray(x)&&typeof x==='object'&&
    Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
  const text=(v:string,max:number)=>typeof v==='string'&&v.length<=max&&!/[\p{Cs}\p{Cf}\p{Cc}]/u.test(v.replace(/[\n\r\t]/g,''));
  const copy=(v:Copy|ItemCopy,schema:object)=>keys(v,Object.keys(schema))&&
    Object.entries(v).every(([k,s])=>text(s,['name','founded','location','industry'].includes(k)?120:k==='tagline'?240:1800));
  const image=(x:unknown)=>x===''||matchId(x);
  const team=doc&&Object.hasOwn(doc,'teamImage');
  if(!keys(doc,['template','zh','en','logo','cover','office','items',...(team?['teamImage']:[])])||
     (team&&!image(doc.teamImage))||
     !['business','studio','careers'].includes(doc.template)||!copy(doc.zh,sections)||!copy(doc.en,sections)||
     !image(doc.logo)||!image(doc.cover)||!image(doc.office)||!Array.isArray(doc.items)||doc.items.length>48)return false;
  return doc.items.every(i=>keys(i,['id','type','visible','image','link','related','zh','en'])&&
    matchId(i.id)&&(i.type==='case'||i.type==='product')&&image(i.image)&&typeof i.visible==='boolean'&&
    (i.link===''||typeof i.link==='string'&&!!external(i.link))&&image(i.related)&&
    (i.related===''||i.type==='product'&&doc.items.some(c=>c?.type==='case'&&c.id===i.related))&&
    copy(i.zh,itemFields)&&copy(i.en,itemFields))&&
    new Set(doc.items.map(i=>i.id)).size===doc.items.length&&new TextEncoder().encode(JSON.stringify(doc)).byteLength<=80000;
}
export type JobListing={title:string;url:string};
export type Material={id:string;name:string;size:number};
export type Version={version:number;at:number;action:string};
export type CompanyView={
  draft:CompanyDoc;version:number;review:number|null;slug:string;publicOrigin:string;
  allowed:boolean;publishable:boolean;assets:Material[];grants:Record<string,string>;
  textExhibit?:boolean;
  history:Version[];published:null|{id:string;at:number;version:number;contact:boolean;team:boolean};
  calls:number;ready:boolean;
  address?:{owner:boolean;state:string;until:number|null;days:number|null};
};
