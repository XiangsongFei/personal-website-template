import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {textCommand,textCommandDigest,textSections,resumeTextPath} from '../../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {installCookies} from './j4-browser-files.mjs';

const origin='https://localhost:19441';
const projectEntry=(id,position,zh,en)=>({id,position,translations:{zh:{title:zh},en:{title:en}},methods:{zh:[],en:[]}});

export async function prepareJ4SourceProjects({files,dispatch,credentials,owners,persist,project}){
  const [alice,bob]=owners;
  async function request(owner,path,{method='GET',body,headers}={}){
    return dispatch(path,{method,headers:{...credentials.get(owner.slot),...headers,
      ...(body?{origin,'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  }
  async function read(owner,path){
    const reply=await request(owner,path);
    assert.equal(reply.status,200,'J4_SOURCE_PREVIEW_READ '+path);
    assert.equal(reply.headers.get('cache-control'),'private, no-store');
    assert.equal(reply.headers.get(workspaceScopeHeader),credentials.get(owner.slot)[workspaceScopeHeader]);
    return reply.json();
  }
  async function save(owner,revision,entries,requestId){
    const content={entries};
    const command=textCommand({siteId:owner.siteId,requestId,section:'projects',expectedRevision:revision,content});
    const key={siteId:owner.siteId,section:'projects',requestId,expectedRevision:revision,digest:await textCommandDigest(command)};
    try{
      const reply=await request(owner,resumeTextPath+'/save',{method:'POST',body:command});
      const result=await reply.json();
      assert.equal(reply.status,200,'J4_SOURCE_PROJECT_SAVE '+JSON.stringify(result));
      assert.deepEqual(result.snapshot,{siteId:owner.siteId,section:'projects',revision:revision+1,content:command.content});
      const check=await request(owner,resumeTextPath+'/operation',{method:'POST',body:key});
      assert.equal(check.status,200,'J4_SOURCE_PROJECT_RECEIPT');
      const receipt=await check.json();
      assert.deepEqual(receipt.snapshot,result.snapshot);
      assert.equal(receipt.requestId,requestId);
      assert.equal(receipt.digest,key.digest);
      const persisted=files.confirmProject(requestId);
      assert.deepEqual(persisted,{revision:revision+1,content:command.content,requestId,digest:key.digest,
        uid:owner.uid,sid:owner.sid,basis:revision});
      return key;
    }catch(error){
      if(files.stopForUnconfirmedProject(requestId)){
        const lookup=await request(owner,resumeTextPath+'/operation',{method:'POST',body:key}).catch(()=>null);
        const body=await lookup?.json().catch(()=>null);
        const proof=files.confirmProject(requestId);
        persist({projectStop:{requestId,worker:lookup?.status??null,
          outcome:proof&&lookup?.status===200&&body?.requestId===requestId&&body?.digest===key.digest?'CONFIRMED_ORIGINAL':'UNKNOWN'}});
      }
      throw error;
    }
  }
  const [main,other,foreign]=project?.entries??[randomUUID(),randomUUID(),randomUUID()];
  const [aliceFirst,bobFirst,aliceRevision]=project?.saves??[randomUUID(),randomUUID(),randomUUID()];
  const first=projectEntry(main,0,'地图项目','Map Project');
  const remote=projectEntry(foreign,0,'另一个站点','Other Owner Project');
  const revised=[projectEntry(other,0,'新项目','New Project'),projectEntry(main,1,'城市地图','City Map')];
  await save(alice,0,[first],aliceFirst);
  const foreignKey=await save(bob,0,[remote],bobFirst);
  const crossReceipt=await request(alice,resumeTextPath+'/operation',{method:'POST',body:foreignKey});
  assert.equal(crossReceipt.status,403,'J4_SOURCE_OTHER_OWNER_ORIGINAL');
  await crossReceipt.body?.cancel();
  return {
    aliceProject:{project:main},bobProject:{project:foreign},
    async revise(){await save(alice,1,revised,aliceRevision);},
    async preview({projectImage,expectedRevision}){
      const before=await read(alice,'/api/files');
      const reply=await read(alice,savedPreviewPath);
      const confirmed=await request(alice,savedPreviewPath,{method:'HEAD'});
      assert.equal(confirmed.status,200);
      assert.equal(confirmed.headers.get(workspaceScopeHeader),credentials.get('alice')[workspaceScopeHeader]);
      const after=await read(alice,'/api/files');
      const project=reply.snapshot.sections.find(row=>row.section==='projects');
      assert.equal(reply.state,'ready');
      assert.equal(reply.snapshot.siteId,alice.siteId);
      assert.deepEqual(reply.snapshot.sections.map(row=>row.section),textSections);
      assert.deepEqual(project,{siteId:alice.siteId,section:'projects',revision:expectedRevision,
        content:{entries:expectedRevision===1?[first]:revised}});
      assert.equal(before.siteId,alice.siteId);
      assert.deepEqual(after,before);
      assert.equal(after.references['project:'+main],projectImage.assetId);
      assert.equal(after.references['project:'+other],undefined);
      const asset=after.files.find(row=>row.id===projectImage.assetId);
      assert.equal(asset.sha256,projectImage.sha256);
      const otherPreview=await read(bob,savedPreviewPath);
      const otherFiles=await read(bob,'/api/files');
      assert.equal(otherPreview.snapshot.siteId,bob.siteId);
      assert.deepEqual(otherPreview.snapshot.sections.find(row=>row.section==='projects').content,{entries:[remote]});
      assert.equal(otherFiles.siteId,bob.siteId);
      assert.deepEqual(otherFiles.files,[]);
      const switched=await request(bob,savedPreviewPath,{headers:{[workspaceScopeHeader]:credentials.get('alice')[workspaceScopeHeader]}});
      assert.equal(switched.status,409);
      await switched.body?.cancel();
      persist({sourcePrivatePreview:{projectRevision:project.revision,fileRevision:after.revision,assetId:asset.id,
        nativeVersion:projectImage.nativeVersion,sha256:asset.sha256,textSections:reply.snapshot.sections.length+1,
        crossReceipt:403,otherSiteScope:409,projectOrder:project.content.entries.map(row=>row.id)}});
      return {entry:'local-'+main,title:project.content.entries.at(-1).translations.en.title,version:projectImage.nativeVersion,
        assetId:asset.id,fileName:asset.name};
    },
  };
}


export async function verifyJ4SourcePreviewBrowser({browser,actor,entry,title,fileName}){
  const record='.editor-records > .record-list > li[data-entry-id="'+entry+'"]';
  const field=record+' [data-edit-field="title"][data-edit-locale="en"]';
  const dirty='Local-only City Map';
  const dialog='dialog[open]';
  const count=selector=>browser.exec('return document.querySelectorAll(arguments[0]).length;',selector);
  const waitValue=value=>browser.ready('return document.querySelector(arguments[0])?.value===arguments[1];',field,value);
  const pick=(selector,value)=>browser.exec(`const choice=document.querySelector(arguments[0]);choice.value=arguments[1];
    choice.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
  const show=label=>browser.ready(`const [entry,label]=arguments;
    const row=document.querySelector('dialog[open] [data-site-section="projects"] [data-preview-entry="'+entry+'"]');
    const image=row?.querySelector('img.private-asset-image');
    const images=[...document.querySelectorAll('dialog[open] [data-site-section="projects"] img.private-asset-image')];
    return row?.querySelector('h3')?.textContent===label&&image?.alt===label&&image.complete&&image.naturalWidth===96
      &&images.length===1&&images[0]===image;
  `,entry,label);
  await installCookies(browser,actor);
  await browser.native.navigate('/dashboard/editor#projects');
  await browser.ready('return !!document.querySelector(arguments[0]);',record+' button.record-title');
  if(await browser.exec('return document.querySelector(arguments[0]).getAttribute("aria-expanded")==="false";',record+' button.record-title'))
    await browser.native.pointerClick(record+' button.record-title');
  await waitValue(title);
  await browser.native.pointerClick(field);
  await browser.exec(`window.j4TrustedPreviewInput=false;
    document.querySelector(arguments[0]).addEventListener('input',event=>{window.j4TrustedPreviewInput=event.isTrusted;},{once:true});`,field);
  await browser.native.pressKey('Meta+a');
  await browser.native.typeKeys(dirty);
  await waitValue(dirty);
  assert.equal(await browser.exec('return window.j4TrustedPreviewInput;'),true);
  await browser.native.pointerClick('.dashboard-header .dashboard-preview-button');
  await browser.ready('return !!document.querySelector(arguments[0]);',dialog+' select');
  await pick(dialog+' select[aria-label="内容语言"], '+dialog+' select[aria-label="Content language"]','en');
  await show(dirty);
  await browser.screenshot('source-preview-current-dirty');
  await pick(dialog+' select[aria-label="来源"], '+dialog+' select[aria-label="Source"]','saved');
  await browser.ready('return /已确认保存的私人草稿|Confirmed private saved draft/.test(document.querySelector("dialog[open] [role=status]")?.textContent??"");');
  await show(title);
  await browser.screenshot('source-preview-saved');
  await browser.native.pointerClick(dialog+' button.site-preview-close');
  assert.equal(await count(dialog),0);
  await waitValue(dirty);
  return {browser:browser.native.info,retainedUnsaved:true,savedTitle:title,projectImage:fileName};
}
