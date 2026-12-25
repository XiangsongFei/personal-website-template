// P2 uses the browser's authenticated Worker endpoints. No admin routes or
// raw request values may enter the timing report.
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {openBrowser,origin} from './s5-context.mjs';
import {login,logout,runHostedBrowser} from './s5-hosted.mjs';
import {workspaceScopeHeader,introductionPath} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,textSections} from '../../lib/editor/resume-text.ts';
import {savedPreviewPath,parseSavedPreview} from '../../lib/editor/saved-preview.ts';
import {j6OwnerPath} from '../../lib/publication/j6-release-contract.ts';
import {textReviewPath,rehearsalOrigin} from '../../lib/publication/text-review.ts';

class Failure extends Error{}
function verify(ok,label){if(!ok)throw new Failure(label);}
const timer=()=>Math.round(performance.now());
const button=(at,name)=>at.getByRole('button',{name,exact:true});
const editor=origin+'/dashboard/editor';
const note=(label,details)=>console.log('P2',label,JSON.stringify(details));
const slugs=['birch-map-p2','coral-lab-p2'];
const savePath=resumeTextPath+'/save';
export async function runP2Core(t,app,accounts){
  let duplicate=false;
  const checked={...app,async dispatchFetch(url,init){
    const reply=await app.dispatchFetch(url,init);
    if(!duplicate&&url===origin+j6OwnerPath&&init.method==='POST'&&reply.status===200){
      duplicate=true;
      const original=await reply.clone().json();
      verify(original.state==='confirmed','missing receipt');
      const repeated=await app.dispatchFetch(url,init);
      verify(repeated.status===200&&isDeepStrictEqual(await repeated.json(),original),'duplicate response mismatch');
      note('duplicate', {status:200,sameReceipt:true});
    }
    return reply;
  }};
  const result=await runHostedBrowser(t,checked,{accounts,slugs});
  verify(duplicate,'duplicate check absent');
  return result;
}
async function api(client,path,body,expected=200,scope=client.scope,method=body?'POST':'GET'){
  const result=await client.page.evaluate(async({path,body,scope,key,method})=>{
    const start=performance.now();
    const r=await fetch(path,{method,redirect:'error',cache:'no-store',headers:{[key]:scope,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    const value=method==='HEAD'?null:await r.json();
    return {status:r.status,value,ms:Math.round(performance.now()-start),matched:r.headers.get(key)===scope};
  },{path,body,scope,key:workspaceScopeHeader,method});
  if(expected!==null)verify(result.status===expected,path+' expected '+expected+' received '+result.status);
  if(result.status===200)verify(result.matched,'wrong workspace scope');
  return result;
}
async function connect(open,account,id){
  const c=await open(id==='A'?1440:390);
  c.context.setDefaultTimeout(30000);
  await login(c,account);
  c.scope=await c.page.evaluate(async key=>(await fetch('/dashboard/editor',{method:'HEAD',cache:'no-store'})).headers.get(key),workspaceScopeHeader);
  verify(/^[a-f0-9]{64}$/.test(c.scope),'workspace qualification');
  c.id=id;
  await c.page.waitForLoadState('networkidle');
  return c;
}
async function preview(app,c,sample){
  const first=app.calls.length;
  const {ms,value}=await api(c,savedPreviewPath);
  const group=app.calls.slice(first);
  const ops=group.map(row=>row.view??row.op);
  const data=parseSavedPreview(value.snapshot);
  note('GET',{actor:c.id,sample,ms,ops,wire:group.map(row=>[row.status,row.elapsed]),intro:data?.introduction.revision});
  verify(isDeepStrictEqual(ops,['get_my_site','source','source']),'unexpected preview call set');
  verify(data&&value.state==='ready'&&(!c.site||data.siteId===c.site),'preview mismatch');
  c.site=data.siteId;
  const mark=app.calls.length;
  const head=await api(c,savedPreviewPath,null,200,c.scope,'HEAD');
  const confirmation=app.calls.slice(mark).map(row=>row.view??row.op);
  note('HEAD',{actor:c.id,sample,ms:head.ms,ops:confirmation});
  verify(isDeepStrictEqual(confirmation,['get_my_site']),'unexpected confirmation');
  return data;
}
function command(c,snapshot,section,content){
  return {siteId:c.site,section,content,requestId:randomUUID(),
    expectedRevision:snapshot.sections.find(s=>s.section===section).revision};
}
async function ten(app,c){
  const snap=await preview(app,c,'first-probe');
  const writes=[];
  for(const section of textSections){
    const content=sampleText(section);
    if(section==='profile'){
      content.translations.zh.name='私稿'+c.id;
      content.translations.en.name='Private '+c.id;
    }
    if(section==='links')content.shared.email='hidden-'+c.id.toLowerCase()+'@example.invalid';
    const cmd=command(c,snap,section,content);
    const {value}=await api(c,savePath,cmd);
    verify(value.state==='saved'&&value.snapshot.siteId===c.site&&value.snapshot.revision===cmd.expectedRevision+1,'save '+section);
    writes.push(value.snapshot);
  }
  const after=await preview(app,c,'after-nine-saves');
  verify(after.introduction.revision>0&&isDeepStrictEqual(after.introduction,snap.introduction),'introduction changed');
  for(const row of writes)verify(isDeepStrictEqual(row,after.sections.find(r=>r.section===row.section)),'readback '+row.section);
  const again=await preview(app,c,'repeat');
  verify(isDeepStrictEqual(again,after),'unstable snapshot');
  note('ten-sections',{actor:c.id,count:writes.length+1});
  return again;
}
async function races(app,c,prior,slug){
  const status=async()=> (await api(c,j6OwnerPath)).value;
  const initial=await status();
  const review=await api(c,textReviewPath,{siteId:c.site,slug,revision:initial.revision,contact:false,links:false,email:false});
  verify(review.value.versionId,'review missing');
  const base=prior.sections.find(s=>s.section==='profile');
  const edit=name=>{
    const content=structuredClone(base.content);
    content.translations.en.name=name;
    return command(c,prior,'profile',content);
  };
  const results=await Promise.all(['River','Willow'].map(name=>api(c,savePath,edit(name),null)));
  verify(isDeepStrictEqual(results.map(r=>r.status).sort(),[200,409]),'concurrent save outcomes '+results.map(r=>r.status));
  const win=results.find(r=>r.status===200).value.snapshot;
  verify(win.revision===base.revision+1,'multiple revisions');
  await api(c,j6OwnerPath,{action:'publish',siteId:c.site,sourceVersionId:review.value.versionId,
    publicationRevision:initial.revision,requestId:randomUUID()},409);
  verify(isDeepStrictEqual(initial,await status()),'stale submission changed pointer');
  note('CAS',{oneSaved:true,other:409,staleReview:409,unchanged:true});
  let source=0,changed=false;
  const stable=await preview(app,c,'pre-interleave');
  const cmd=command(c,stable,'profile',{...win.content,translations:{...win.content.translations,
    en:{...win.content.translations.en,name:'After second save'}}});
  app.controls.before=async({op,args})=>{
    if(op==='s5_release'&&args.view_key==='source'&&++source===2){
      const r=await api(c,savePath,cmd);
      changed=r.value.snapshot.revision===win.revision+1;
    }
  };
  let race;
  try{race=await api(c,savedPreviewPath,null,409);}
  finally{delete app.controls.before;}
  verify(source===2&&changed&&race.value.code==='PREVIEW_CHANGED'&&!race.value.snapshot,'mixed read');
  const latest=await preview(app,c,'recovery');
  verify(latest.sections.find(row=>row.section==='profile').revision===win.revision+1,'read recovery');
  note('interleave',{sources:source,before:win.revision,after:win.revision+1,http:409,code:race.value.code});
}
async function translation(c){
  const p=c.page;
  await p.bringToFront();
  await p.goto(editor+'#introduction');
  const area=lang=>p.locator('.editor-introduction textarea[data-edit-locale='+lang+']');
  await area('zh').fill('我用 Figma 整理社区导航设计方案。');
  const save=async()=>{
    const [r]=await Promise.all([p.waitForResponse(r=>r.url()===origin+introductionPath&&r.request().method()==='POST'),
      p.locator('.editor-save').click()]);
    verify(r.status()===200,'intro save');
    const data=await r.json();
    verify(data.state==='saved','save unconfirmed');
    await p.locator('.editor-change-summary').getByText(/已保存个人介绍/).first().waitFor();
    return data.draft;
  };
  const before=await save();
  await area('zh').click();
  await p.locator('.editor-introduction .editor-ai-menu summary').click();
  await button(p,'重新翻译为英文').click();
  const dialog=p.locator('dialog.s412-ai-dialog');
  await dialog.locator('.s412-ai-check input').check();
  const [generated]=await Promise.all([p.waitForResponse(r=>r.url()===origin+'/api/ai/suggest'),button(dialog,'查看建议').click()]);
  verify(generated.status()===200&&(await generated.json()).synthetic===true,'mock translation');
  await button(dialog,'采用到未保存草稿').click();
  await dialog.getByText('已填写到草稿，尚未保存。').waitFor();
  await button(dialog,'关闭').click();
  const expected='I used Figma to put together community navigation designs.';
  verify(await area('en').inputValue()===expected,'translation not adopted');
  const peer=await c.context.newPage();
  await peer.goto(editor+'?preview=saved');
  const canvas=peer.locator('dialog.site-preview-dialog[open] .public-preview');
  await canvas.locator('h1').waitFor();
  await canvas.locator('.public-nav-language').click();
  const old=before.record.translations.en;
  await canvas.getByText(old,{exact:true}).first().waitFor();
  verify(!(await canvas.innerText()).includes(expected),'adoption persisted before save');
  await p.bringToFront();
  const refresh=peer.waitForResponse(r=>r.url()===origin+savedPreviewPath&&r.request().method()==='GET');
  const start=timer(),updated=await save(),ack=timer();
  verify(updated.revision===before.revision+1&&updated.record.translations.en===expected,'translated version');
  const reply=await refresh;
  verify(reply.status()===200&&(await reply.json()).snapshot.introduction.revision===updated.revision,'cross-tab stale');
  await canvas.getByText(expected,{exact:true}).first().waitFor();
  const end=timer();
  note('cross-tab',{saveToVisible:end-start,ackToVisible:end-ack,before:before.revision,after:updated.revision,translation:true});
  await canvas.screenshot({path:join(process.env.S5_EVIDENCE,'p2-auto-refresh.png')});
  await peer.close();
}
export async function runP2Extra(t,app,accounts){
  let phase='login';
  try{
    const open=await openBrowser({signal:t.signal,after:callback=>t.after(async()=>{
      try{await callback();}catch{throw new Failure('P2 browser teardown');}
    })},app);
    const a=await connect(open,accounts[0],'A');
    const b=await connect(open,accounts[1],'B');
    phase='ten sections A';const one=await ten(app,a);
    phase='ten sections B';const two=await ten(app,b);
    verify(a.site!==b.site,'site ownership');
    await api(a,savedPreviewPath,null,409,b.scope);
    phase='stale and mixed versions';await races(app,a,one,slugs[0]);
    verify(isDeepStrictEqual(two,await preview(app,b,'after-A-race')),'B changed');
    phase='translation and cross-tab';await translation(a);
    phase='visitor isolation';
    const v=await open(390);
    for(const [i,slug] of slugs.entries())for(const path of ['/','/en']){
      const r=await v.page.goto(rehearsalOrigin(slug)+path);
      const html=await r.text();
      verify(r.status()===200&&html.includes((path==='/'?['唐禾','顾川']:['He Tang','Chuan Gu'])[i])&&
        !/hidden-[ab]@|private-map@|After second save|私稿[AB]|mailto:/.test(html),'visitor isolation');
    }
    for(const old of ['field-guide','tidal-mapping']){
      const r=await v.page.goto(rehearsalOrigin(old)+'/');
      verify(r.status()===404,'predecessor address visible');
    }
    phase='logout';
    for(const c of [a,b]){
      await logout(c);
      await api(c,savedPreviewPath,null,401);
      await c.context.close();
    }
    await v.context.close();
    note('isolation',{scopeConflict:409,loggedOut:401,previousAddresses:404,hiddenFields:true});
  }catch(e){
    throw Error('S5-L3 P2 '+phase+' '+(e instanceof Failure?e.message:e.name));
  }
}
