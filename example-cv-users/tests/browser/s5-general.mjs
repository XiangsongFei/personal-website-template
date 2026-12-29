import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {generalFixture,button,website,editor} from '../fixtures/s5-general.mjs';
import {textSections,resumeTextPath} from '../../lib/editor/resume-text.ts';
import {introductionPath,prepareIntroduction} from '../../lib/editor/introduction-dto.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {addressPath,textReviewPath} from '../../lib/publication/text-review.ts';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {privateControl} from '../../scripts/s5/general-install.mjs';

export const names={a:['陆知遥','Zhiyao Lu'],b:['安言','Yan An']};
const now=()=>Math.round(performance.now());
const log=(kind,data)=>console.log('MEASURE',kind,JSON.stringify(data));
export function material(section,id){
 const x=sampleText(section),[zh,en]=names[id];
 if(section==='profile'){
  x.translations.zh.name=zh;x.translations.en.name=en;x.shared.footerName=en;
 }else if(section==='contact'){
  x.translations.zh.availability='十月起接受跨学科合作';
  x.translations.en={contactLabel:'Contact',availability:'Open to new projects in October'};
 }else if(section==='links'){
  x.shared.email='secret-'+id+'@example.invalid';x.shared.linkedInDisplayName=en;
 }else if(section==='site-text'){
  x.navigation.zh.experience='工作经历';
  x.translations.zh={educationLabel:'教育经历',experienceLabel:'工作经历',projectHeading:'项目经历',skillsLabel:'技能',honorsLabel:'荣誉奖项'};
  x.translations.en={educationLabel:'Education',experienceLabel:'Experience',projectHeading:'Projects',skillsLabel:'Skills',honorsLabel:'Awards'};
 }else{
  if(section==='projects'){
    const row=sampleText(section).entries[0];row.position=3;x.entries.push(row);
  }
  for(const [i,row] of x.entries.entries()){
   const {zh:z,en:e}=row.translations;
   const period=(2016+i*2)+'–'+(2018+i*2);
   if(section==='education'){
    z.title=['南岸大学建筑与城市规划学院公共信息无障碍设计跨学科研究中心','青洲设计学院','北城大学'][i];
    e.title=['Southbank University Centre for Accessible Public Information and Urban Design','Green Isle Design Institute','North City College'][i];
    z.program='城市设计与公共服务';e.program='Interdisciplinary Urban Design and Community Information Systems';z.period=e.period=period;
   }else if(section==='experience'){
    z.organization=['林间导览工作室','远川研究所','城市观察中心'][i];e.organization=['Forest Wayfinding Studio','River Research Institute','City Observatory'][i];
    z.title='公共空间信息设计师\n社区协作项目负责人';e.title='Public information designer & community research lead';
    z.period=e.period=period;z.description='带领居民重新标记社区内 12 条步行线路。\n将无障碍入口和临时封路信息整合到地图中。';
    e.description='Mapped 12 routes with local residents.\nDesigned a guide for step-free entrances and temporary closures.';
   }else if(section==='projects'){
    z.title=['跨越河流、车站与老城区的双语步行地图 <南岸> & 口袋手册','公园里的无障碍路径','一个人的街区档案','图书馆入口标识'][i];
    e.title=['Bilingual wayfinding across rivers, stations and neighbourhoods <Southbank> & pocket guide','Step-free routes through local parks','Neighbourhood archive','Library signage'][i];
    z.description='在社区实地访谈中收集反馈，持续更新导览信息。';e.description='A public guide refined through field observation and interviews.';
    z.period=e.period=period;
    if(i===3&&id==='b')delete row.translations.zh;
   }else if(section==='awards'){
    z.name=['公共服务设计奖','开放地图计划入选','社区观察奖'][i];e.name=['Civic design award','Open maps selection','Community research prize'][i];
    z.year=e.year=String(2020+i);
   }
  }
 }
 return x;
}
export async function fill(c,full=true){
 const initial=await c.preview();c.target=initial.siteId;
 for(const section of full?textSections:['profile','projects']){
  const content=material(section,c.id);
  const cmd={siteId:c.target,section,content,requestId:randomUUID(),expectedRevision:initial.sections.find(s=>s.section===section).revision};
  const r=await c.api(resumeTextPath+'/save',cmd);
  assert.equal(r.body.state,'saved');assert.equal(r.body.snapshot.siteId,c.target);
 }
 const input=prepareIntroduction(initial.introduction,{zh:'我在沿海城市从事公共信息设计，关注步行和无障碍出行。',en:'I design public information for coastal cities, with a focus on walking and accessibility.'},randomUUID());
 assert.equal((await c.api(introductionPath,input.body)).body.state,'saved');
 const data=await c.preview();
 assert.equal(data.introduction.revision,initial.introduction.revision+1);
 assert.equal(data.sections.filter(r=>r.revision>0).length,full?9:2);
 return data;
}
export async function reserve(c,slug){
 const {p}=c;
 await p.goto(website);
 const panel=p.locator('.text-release[data-release-phase=ready]');
 await panel.waitFor();
 assert.equal(await panel.getByRole('checkbox',{checked:true}).count(),0);
 const input=panel.locator('#release-slug');
 assert.equal(await input.inputValue(),'');
 await input.fill(slug.toUpperCase());
 await button(panel,'检查网址').click();
 await button(panel,'确认预留此网址').click();
 await panel.getByText(/已预留，域名尚未配置/).waitFor();
 assert.equal(await input.inputValue(),slug);
 assert.equal(await input.evaluate(el=>el.readOnly),true);
 await p.reload();await panel.waitFor();assert.equal(await input.inputValue(),slug);
 return panel;
}
export async function profile(c,name){
 const data=await c.preview(),row=data.sections.find(s=>s.section==='profile');
 row.content.translations.zh.name=name;
 return (await c.api(resumeTextPath+'/save',{siteId:c.target,section:'profile',content:row.content,expectedRevision:row.revision,requestId:randomUUID()})).body.snapshot;
}
export async function performanceSamples(f,c,count){
 const {p}=c;
 const start=now();
 for(let i=0;i<count;i++){
  const first=f.calls.length,from=now();
  await c.api(savedPreviewPath);
  const mark=now(),group=f.calls.slice(first),rpc=group.filter(x=>x.kind==='sql');
  assert.deepEqual(rpc.map(x=>x.op),['get_my_site','source','source']);
  await c.api(savedPreviewPath,null,200,{method:'HEAD'});
  const headOps=f.calls.slice(first+group.length).filter(x=>x.kind==='sql').map(x=>x.op);
  assert.equal(headOps.length,1);
  log('probe',{i,headOps,auth:group.filter(x=>x.kind==='auth').reduce((a,b)=>a+b.ms,0),sql:rpc.map(x=>x.ms),get:mark-from,head:now()-mark});
 }
 for(let i=0;i<count;i++){
  const req=f.requests.length,from=now();
  await p.goto(editor+'?preview=saved');
  const canvas=p.locator('dialog.site-preview-dialog[open] .public-preview');
  await canvas.getByRole('heading',{name:names[c.id][0],exact:true}).waitFor();
  const visible=now();
  await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  const rendered=now();
  await canvas.locator('.public-nav-language').click();
  await canvas.getByRole('heading',{name:names[c.id][1],exact:true}).waitFor();
  const rows=f.requests.slice(req);
  log('ui',{i,visible:visible-from,rendered:rendered-from,language:now()-rendered,
    assets:rows.filter(x=>x.path.startsWith('/_next/')).length,
    worker:rows.find(x=>x.method==='GET'&&x.path===savedPreviewPath)?.ms});
 }
 assert.ok(now()>start);
}
if(process.argv[1]?.endsWith('/s5-general.mjs')){
 test('three accounts, appearance and independent reservation on compiled Worker', {timeout:220000},async t=>{
  const f=await generalFixture(t);
  const a=await f.login('a'),b=await f.login('b',390),c=await f.login('c');
  assert.equal(await a.p.locator('a[href="/dashboard/files"]').count(),0);
  for(const path of ['/dashboard/files','/api/files']){
   assert.equal(await a.p.evaluate(async path=>(await fetch(path,{redirect:'manual'})).status,path),404);
  }
  const data=await fill(a);
  await fill(b,false);
  const empty=await c.preview();
  assert.equal(new Set([a.target,b.target,empty.siteId]).size,3);
  assert.equal(empty.sections.filter(x=>x.revision>0).length,0);
  assert.equal(empty.introduction.revision,0);
  await c.api(savedPreviewPath,null,409,{scope:a.scope});
  await b.api(addressPath,{siteId:a.target,action:'check',slug:'something'},403);
  await c.api(addressPath,{siteId:empty.siteId,action:'reserve',slug:'xiangsongfei'},409);
  await a.p.bringToFront();await performanceSamples(f,a,5);
  const panel=await reserve(a,'coastal-atlas');
  await panel.screenshot({path:join(process.env.S5_EVIDENCE,'reserved.png')});
  await button(panel,'查看发布前审核').click();
  const dialog=a.p.locator('dialog.publication-review[open]');
  await dialog.locator('h1').waitFor();
  assert.equal(await dialog.getByRole('checkbox').count(),0);
  assert.doesNotMatch(await dialog.innerText(),/secret-a@|十月起|隔离测试/);
  await button(dialog,'关闭').click();
  await a.api(j6OwnerPath,{siteId:a.target,requestId:randomUUID(),action:'publish',publicationRevision:0,sourceVersionId:randomUUID()},404);
  await b.p.bringToFront();await reserve(b,'snow-lab');
  for(const [who,palette] of [[a,'evergreen'],[b,'indigo']]){
   const input={siteId:who.target,requestId:randomUUID(),expectedRevision:0,appearance:{...defaultPreviewAppearance,palette}};
   assert.equal((await who.api('/api/appearance',input)).body.snapshot.appearance.palette,palette);
  }
  assert.equal((await a.api('/api/appearance')).body.appearance.palette,'evergreen');
  assert.equal((await c.api('/api/appearance')).body.revision,0);
  assert.deepEqual(await a.preview(),data);
  await f.f.sql(privateControl('suspend',f.auth.ids.B));
  await b.api(savedPreviewPath,null,403);await b.api(textReviewPath,null,403);
  await f.f.sql(privateControl('resume',f.auth.ids.B));await b.api(textReviewPath);
  await f.logout(b);await f.logout(c);
  await f.logout(a,false);await a.api(savedPreviewPath,null,401);
  const switched=await f.login('b',1440,a.c);
  const switchedData=await switched.preview();
  assert.equal(switchedData.siteId,b.target);
  assert.equal((await switched.api('/api/appearance')).body.appearance.palette,'indigo');
  await f.logout(switched);
  const again=await f.login('a');
  assert.equal((await again.preview()).siteId,a.target);
  assert.equal((await again.api('/api/appearance')).body.appearance.palette,'evergreen');
  await f.logout(again);
 });
}
