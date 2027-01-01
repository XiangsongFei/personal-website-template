import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {companyHtml} from '../../lib/company/template.ts';
import {slots,validCompany} from '../../lib/company/model.ts';
import {sampleCompany} from './sample.mjs';

for(const lang of ['zh','en']){
 test('stable attachments and distinct business, studio, careers order · '+lang,()=>{
  const draft=sampleCompany(),caseId=draft.items[2].id;
  draft.logo=randomUUID();draft.items[2].image=randomUUID();
  const source=structuredClone(draft),pins=slots(draft);
  const options={lang,images:new Map([['logo','/logo'],[caseId,'/art']]),details:new Map([[caseId,'/view']]),
    path:'/company/leaf',team:true,contact:false};
  const jobs=[{title:'Demo listing',url:'https://jobs.example.invalid/1'}];
  for(const kind of ['business','studio','careers']){
   draft.template=kind;
   assert.ok(validCompany(draft));
   const html=companyHtml(draft,options);
   assert.deepEqual(source,{...draft,template:'business'});
   assert.deepEqual(slots(draft),pins);
   for(const key of ['case','product','about','team','office','culture','join']){
    assert.equal(html.split('id="'+key+'"').length,2,key);
   }
   const at=key=>html.indexOf('id="'+key+'"');
   if(kind==='business')assert.ok(at('product')<at('case'));
   if(kind==='studio')assert.ok(at('case')<at('about')&&at('case')<at('product'));
   if(kind==='careers'){
    assert.ok(at('culture')<at('product')&&at('office')<at('case'));
    assert.match(html,/暂无已确认的公开岗位|No confirmed openings/);
    assert.doesNotMatch(html,/\/careers\?lang=/);
   }
   assert.ok(html.includes('href="/view"'));
   assert.ok(html.includes('#i-'+caseId));
   const active=companyHtml(draft,{...options,jobs});
   assert.ok(active.includes('/company/leaf/careers?lang='+lang));
   const hidden=companyHtml(draft,{...options,virtual:true,jobs,team:false});
   assert.doesNotMatch(hidden,/id="(?:join|team|contact)"|\/careers\?lang=|jobs\.example|portfolio\.example/);
   assert.match(hidden,/虚构站点|Fictional demonstration/);
  }
 });
 test('no stale call to action when the last job disappears · '+lang,()=>{
   const draft=sampleCompany();draft[lang].join='';
   const options={lang,path:'/company/a',team:false,contact:false,careers:true,images:new Map()};
   const html=companyHtml(draft,options);
   assert.match(html,/暂无已确认的公开岗位|No confirmed openings/);
   assert.doesNotMatch(html,/https:\/\//);
   const active=companyHtml(draft,{...options,jobs:[{title:'Active role',url:'https://jobs.example.invalid/1'}]});
   assert.match(active,/Active role/);assert.doesNotMatch(active,/暂无已确认的公开岗位|No confirmed openings/);
 });
}
