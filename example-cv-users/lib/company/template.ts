import {external,itemFields,itemKinds,sections,type CompanyDoc,type Lang,type JobListing} from './model.ts';
const escape=(v:string)=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
type View={virtual?:boolean;details?:Map<string,string>;lang:Lang;images:Map<string,string>;team:boolean;contact:boolean;path?:string;jobs?:JobListing[];careers?:boolean};
export function companyHtml(doc:CompanyDoc,{lang,images,details,team,contact,path='',jobs=[],careers=false,virtual=false}:View){
 const en=lang==='en',idx=en?1:0,t=(zh:string,english:string)=>en?english:zh;
 const d=doc[lang],title=escape(d.name.trim()||t('企业官网预览','Company website preview'));
 const img=(slot:string,label:string)=>{
   const src=images.get(slot),full=details?.get(slot);
   if(!src)return '';
   const image='<img src="'+escape(src)+'" alt="'+escape(label)+'" loading="lazy" decoding="async">';
   if(!full)return image;
   const description=escape(t('查看高清图片','View full image')+(label?' · '+label:''));
   return '<a class="company-image" href="'+escape(full)+'" aria-label="'+description+'" title="'+description+
     '" target="_blank" rel="noreferrer noopener">'+image+'</a>';
 };
 const paragraph=(s:string)=>s.trim()?'<p>'+escape(s.trim())+'</p>':'';
 const section=(id:string,label:string,body:string)=>body?'<section id="'+id+'"><h2>'+label+'</h2>'+body+'</section>':'';
 const link=(url:string,text:string)=>'<a href="'+escape(url)+'" rel="noopener noreferrer">'+escape(text)+'</a>';
 const heading=(kind:'product'|'case')=>itemKinds[kind][idx];
 const items=(kind:'product'|'case')=>doc.items.filter(i=>i.type===kind&&i.visible&&i[lang].name.trim());
 function group(kind:'product'|'case'){
   const list=items(kind);
   if(!list.length)return '';
   return section(kind,heading(kind),'<div class="items">'+list.map(item=>{
     const x=item[lang];
     const fields=kind==='case'?(['background','need','solution','outcome'] as const):(['detail'] as const);
     const related=items('case').find(c=>c.id===item.related);
     return '<article id="i-'+escape(item.id)+'">'+img(item.id,x.name)+'<h3>'+escape(x.name)+'</h3>'+paragraph(x.intro)+
       fields.map(k=>x[k].trim()?'<h4>'+itemFields[k][idx]+'</h4>'+paragraph(x[k]):'').join('')+
       (related?'<p>'+link('#i-'+related.id,t('相关案例 · ','Case study · ')+related[lang].name)+'</p>':'')+
       (external(item.link)?link(external(item.link),t('了解更多 ↗','Learn more ↗')):'')+'</article>';
   }).join('')+'</div>');
 }
 const route=(toJobs:boolean,l:Lang=lang)=>path+(toJobs?'/careers':'')+'?lang='+l;
 const vacancies=jobs.length?'<div class="vacancies">'+jobs.map(j=>'<p>'+link(j.url,j.title+' ↗')+'</p>').join('')+'</div>':'';
 const work=virtual?'':section('join',sections.join[idx],paragraph(d.join)+(careers?vacancies:jobs.length?
  link(route(true),t('查看招聘岗位','View open roles')):''));
 const facts=(['founded','location','industry'] as const).filter(k=>d[k].trim()).map(k=>'<div><dt>'+sections[k][idx]+'</dt><dd>'+escape(d[k])+'</dd></div>').join('');
 const body=careers?work:[
  section('about',sections.introduction[idx],paragraph(d.introduction)+(facts?'<dl>'+facts+'</dl>':'')),
  doc.template==='careers'?work:'',
  section('business',sections.business[idx],paragraph(d.business)),group('product'),group('case'),
  ...(['strengths','history','credentials','culture','team','office'] as const).map(k=>
    k==='team'&&!team?'':section(k,sections[k][idx],(k==='office'?img('office',sections.office[idx]):'')+paragraph(d[k]))),
  doc.template!=='careers'?work:'',
  contact?section('contact',sections.contact[idx],paragraph(d.contact)):''
 ].join('');
 const nav=careers?link(route(false),t('企业首页','Overview')):[
  ['about',sections.introduction[idx]],['product',heading('product')],['case',heading('case')],
  ['join',sections.join[idx]],['contact',sections.contact[idx]]
 ].map(([k,v])=>body.includes('<section id="'+k+'">')?link('#'+k,v):'').join('');
 const slogan=d.tagline.trim();
 const hero=careers?sections.join[idx]:slogan?escape(slogan):title;
 return '<!doctype html><html lang="'+(en?'en':'zh-CN')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+
   (careers?sections.join[idx]+' · ':'')+title+'</title><style>'+styles+'</style></head><body class="'+doc.template+'">'+
   (virtual?'<p role="note">'+t('虚构站点 · 非认证企业 · 不接受招聘申请','Fictional demonstration · Not a certified employer · No applications')+'</p>':'')+
   '<header><strong>'+img('logo',d.name)+title+'</strong><nav>'+nav+(path&&doc[en?'zh':'en'].name.trim()?link(route(careers,en?'zh':'en'),en?'中文':'English'):'')+
   '</nav></header><main><div class="hero"><h1>'+hero+'</h1>'+(careers?'':img('cover',d.name))+
   '</div>'+body+'</main><footer>'+title+'</footer></body></html>';
}
const styles=`
*{box-sizing:border-box}body{margin:auto;max-width:1120px;padding:0 clamp(20px,5vw,62px);color:#1d3530;background:#fff;font:16px/1.68 system-ui,sans-serif;overflow-wrap:anywhere}
header,nav,strong{display:flex;align-items:center;gap:16px;flex-wrap:wrap}header{padding:22px 0;justify-content:space-between}strong{font-size:18px;gap:10px}strong img{width:46px;height:46px;object-fit:contain}nav{font-size:14px}a{color:#17694f;text-underline-offset:4px}nav a{text-decoration:none;color:inherit}
.hero{padding:clamp(28px,6vw,80px) 0;border-top:2px solid #1d473b}h1,h2,h3,h4,p,dl,dd{margin:0}h1{font-size:clamp(30px,5vw,56px);line-height:1.22;max-width:21em;letter-spacing:-.025em}h2{font-size:clamp(21px,3vw,28px);margin-bottom:18px}h3{font-size:21px}h4{margin-top:16px}p{white-space:pre-line;color:#405650;max-width:74ch}p+p,h3+p,article a{margin-top:10px}section,footer{border-top:1px solid #d5e3dc;padding:36px 0}img{display:block;max-width:100%;height:auto}.hero img{margin-top:28px;width:100%}a.company-image{display:block;cursor:zoom-in}a.company-image:focus-visible{outline:2px solid currentColor;outline-offset:4px}article img,section>img,section>.company-image img{width:100%;margin-bottom:18px}dl{display:flex;flex-wrap:wrap;gap:22px 60px;margin-top:24px}dt,footer{font-size:14px;color:#62716e}dd{font-weight:600}
.items{display:grid;gap:30px;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr))}.items article:only-child{max-width:760px}.studio .items{grid-template-columns:1fr}.careers #join{padding:28px;background:#edf7f0}section{scroll-margin-top:12px}
@media(max-width:580px){nav{gap:12px}section{padding:25px 0}header{padding:16px 0}body{font-size:15px}}
`;
