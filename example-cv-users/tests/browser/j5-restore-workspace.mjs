// Exercise the built Users Worker in a browser with in-memory service bindings.
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {textCommandDigest,textSections} from '../../lib/editor/resume-text.ts';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {freeLocalPort} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {publicationFixture} from '../fixtures/publication-rpc.mjs';
import {runtime} from '../runtime.mjs';

const output=realpathSync(process.env.J5_RESTORE_BROWSER_EVIDENCE);
const kind=process.argv[2];
assert.ok(['chrome','safari'].includes(kind));
const playwright=realpathSync(process.env.S47_PLAYWRIGHT_MODULE);
const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-j5-restore-ui-'));
const name='Restore navigation fixture';
const id=crypto.randomUUID();
const createdAt='2026-12-01T00:00:00Z';
const baseline={introduction:'原已保存简介',profile:'原已保存姓名',palette:'default'};
const saved={introduction:'恢复后简介',profile:'恢复后姓名',palette:'indigo'};
const edited='';
const mode=process.argv[3];
const lost=mode==='receipt';
const textOnly=mode==='text-only';
const lateIntroduction=['late-saved','late-advanced','late-unknown'].includes(mode);
assert.ok(lost||lateIntroduction||mode==='direct'||(textOnly&&kind==='chrome'));
let revision=1,active=baseline,fixture;
const writes=[],lookups=[],restoreStatuses=[],profileSaves=[];

function basis(siteId,number){
  return {siteId,introduction:number,appearance:number,methodPairs:number-1,files:textOnly?0:number-1,
    sections:Object.fromEntries(textSections.map(section=>[section,section==='profile'?number:number-1]))};
}

function getProfile(content){
  return {...content,translations:{...content.translations,zh:{...content.translations.zh,name:active.profile}}};
}

function material(draft){
  return {introduction:{schema_version:1,entries:[draft.introduction.record]},
    sections:Object.fromEntries(draft.sections.map(row=>[row.section,row.revision?row.content:null])),
    appearance:{...defaultPreviewAppearance,palette:active.palette},methodPairs:[],files:[]};
}

async function metadata(request){
  const {target,action,command}=await request.json();
  assert.equal(fixture.auth.principal(request)?.id,fixture.auth.ids.A);
  assert.equal(target,fixture.siteA);
  switch(new URL(request.url).pathname){
    case '/rpc/j5_owner_appearance':
      if(lost&&revision===1)return Response.json({code:'PT503'},{status:503});
      return Response.json({siteId:target,revision,appearance:{...defaultPreviewAppearance,palette:active.palette}});
    case '/rpc/j5_owner_site_version':
      if(action==='list')return Response.json({items:[{id,name,createdAt}],next:null});
      if(action==='current')return Response.json({basis:basis(target,revision),material:material(fixture.draft)});
      assert.deepEqual([action,command.id],['version',id]);
      return Response.json({siteId:target,id,name,createdAt,basis:basis(target,revision),material:material(fixture.draft)});
    case '/rpc/j5_owner_private_restore':
      if(action==='receipt'){
        lookups.push(command.requestId);
        assert.equal(command.requestId,writes.at(-1).requestId);
        return Response.json(writes.at(-1));
      }
      assert.deepEqual([action,command.sourceVersionId,command.expected],['restore',id,basis(target,revision)]);
      revision++;
      active=saved;
      fixture.draft.introduction.revision=revision;
      fixture.draft.introduction.record.translations.zh=active.introduction;
      for(const row of fixture.draft.sections){
        row.revision=row.section==='profile'?revision:revision-1;
        if(row.section==='profile')row.content=getProfile(row.content);
      }
      const receipt={state:'confirmed',siteId:target,requestId:command.requestId,sourceVersionId:id,
        destination:'private-draft',basis:basis(target,revision)};
      writes.push(receipt);
      return lost?Response.json({code:'PT503'},{status:503}):Response.json(receipt);
    default:
      throw Error('Unbound synthetic metadata path');
  }
}

let server;
try{
  const port=await freeLocalPort();
  const origin='https://localhost:'+port;
  fixture=await publicationFixture({origin,combined:true,assetAccess:false,
    seedDraft(draft){
      draft.introduction.record.translations.zh=active.introduction;
      const profile=draft.sections.find(row=>row.section==='profile');
      profile.content=getProfile(profile.content);
    },
    makeRuntime(options){
      const text=options.serviceBindings.USERS_RESUME_TEXT_RPC;
      return runtime({...options,bindings:{...options.bindings,USERS_J5_METADATA_MODE:'candidate'},
        serviceBindings:{...options.serviceBindings,USERS_J5_METADATA_RPC:async request=>{
          try{return await metadata(request);}
          catch(error){console.error('Synthetic metadata fixture failed:',error.message);throw error;}
        },
          USERS_RESUME_TEXT_RPC:async request=>{
            if(request.url.endsWith('/save_resume_text')){
              const {input}=await request.json();
              const row=fixture.draft.sections.find(section=>section.section==='profile');
              assert.equal(fixture.auth.principal(request)?.id,fixture.auth.ids.A);
              assert.deepEqual([input.siteId,input.section,input.expectedRevision],[fixture.siteA,'profile',row.revision]);
              profileSaves.push(input);
              row.revision++;
              row.content=input.content;
              return Response.json({state:'saved',requestId:input.requestId,
                digest:await textCommandDigest(input),snapshot:row});
            }
            const response=await text(request.clone());
            if(!response.ok||!request.url.endsWith('/read_resume_text'))return response;
            const {target,section_key:section}=await request.json();
            if(target!==fixture.siteA)return response;
            return Response.json(fixture.draft.sections.find(row=>row.section===section));
          }}},resolve('dist'));
    }});
  server=await openS49UsersWorker({root,listenPort:port,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime:()=>fixture.miniflare,
    async dispatch({url},forward){
      const response=await forward();
      if(url.pathname.startsWith('/api/site-versions/restore'))restoreStatuses.push(response.status);
      return response;
    }});
  const login=await fixture.miniflare.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookies=login.headers.getSetCookie().map(line=>{
    const [pair]=line.split(';'),equals=pair.indexOf('=');
    return {name:pair.slice(0,equals),value:pair.slice(equals+1),domain:'localhost',path:'/',httpOnly:true,secure:true,sameSite:'Lax'};
  });
  assert.ok(cookies.length);
  const ownerCookies=cookies.map(({name,value})=>name+'='+value).join('; ');
  const ownerPage=await fixture.miniflare.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie:ownerCookies}});
  const scope=ownerPage.headers.get('X-Workspace-Draft-Scope');
  assert.match(scope,/^[a-f0-9]{64}$/);
  const prior=await fixture.miniflare.dispatchFetch(origin+'/api/sites/resume-text/profile',
    {headers:{Cookie:ownerCookies,'X-Workspace-Draft-Scope':scope}});
  assert.equal(prior.status,200);
  const initial=await prior.json();
  const pending={siteId:initial.siteId,section:'profile',requestId:crypto.randomUUID(),expectedRevision:initial.revision,digest:'a'.repeat(64)};
  const pendingKey='ecv:pending-text:v1:'+scope+':profile:'+pending.requestId;
  await withJ3Browser({kind,origin,root,evidence:output,tools:{playwright:{path:playwright},safari:{path:'/usr/bin/safaridriver'}},
    port:kind==='safari'?await freeLocalPort():undefined},async browser=>{
    const {native,exec,ready,screenshot}=browser;
    const marker=crypto.randomUUID();
    const introduction='.editor-pane [data-edit-field="introduction"][data-edit-locale="zh"]';
    const profile='.editor-pane [data-edit-field="name"][data-edit-locale="zh"]';
    const historyPath='/dashboard/history';
    const click=async selector=>{
      await ready('return Boolean(document.querySelector(arguments[0])?.getClientRects().length)&&!document.querySelector(arguments[0]).disabled;',selector);
      await native.pointerClick(selector);
    };
    const section=async name=>{
      const selector='.dashboard-sidebar a[href="#'+name+'"],.dashboard-sidebar a[href="/dashboard/editor#'+name+'"]';
      await click(selector);
      await ready('return location.pathname==="/dashboard/editor"&&location.hash==="#"+arguments[0];',name);
    };
    const history=async()=>{
      await click('.dashboard-sidebar a[href="'+historyPath+'"]');
      await ready('return location.pathname===arguments[0]&&window.j5Navigation===arguments[1];',historyPath,marker);
      await click('.history-tabs button:nth-child(2)');
    };
    const field=(selector,value)=>ready('return document.querySelector(arguments[0])?.value===arguments[1];',selector,value);
    const input=(selector,value)=>exec(`const input=document.querySelector(arguments[0]);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,arguments[1]);
      input.dispatchEvent(new Event('input',{bubbles:true}));`,selector,value);
    const palette=async (value,change)=>{
      await click('.dashboard-preview-button');
      if(change){
        await click('dialog[open] .site-preview-appearance-toggle');
        await click('dialog[open] .site-preview-palette:has(input[value="evergreen"])');
        value='evergreen';
      }
      await ready(`return document.querySelector('dialog[open] [data-preview-palette]')?.dataset.previewPalette===arguments[0];`,value);
      await click('dialog[open] .site-preview-close');
    };
    await native.setCookies(cookies);
    await native.navigate('/dashboard/editor#introduction');
    await field(introduction,baseline.introduction);
    await exec('window.j5Navigation=arguments[0];',marker);
    await exec(`window.j5Restores=[];
      window.addEventListener('ecv:workspace-draft-restored',event=>window.j5Restores.push(event.detail));`);
    let introKey;
    if(lateIntroduction){
      await exec(`const originalFetch=window.fetch.bind(window),scope=arguments[0],prior=arguments[1];
        window.fetch=async (target,init)=>{
          if(new URL(target,location.origin).pathname!=='/api/sites/introduction'||init?.method!=='POST')
            return originalFetch(target,init);
          const {siteId,command}=JSON.parse(init.body);
          const bytes=new TextEncoder().encode(JSON.stringify({operation:'save_text_draft',...command}));
          const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
          const digest=Array.from(hash,value=>value.toString(16).padStart(2,'0')).join('');
          window.j5LateKey='ecv:pending-text:v1:'+scope+':introduction:'+command.request_id;
          return new Promise((resolve,reject)=>{
            window.j5SettleIntro=mode=>{
              window.fetch=originalFetch;
              requestAnimationFrame(()=>requestAnimationFrame(()=>{window.j5LateReplyProcessed=true;}));
              if(mode==='late-unknown')return reject(new TypeError('Synthetic transport loss'));
              const response=mode==='late-saved';
              const value=response?{state:'saved',requestId:command.request_id,digest,changed:false,draft:prior}:{code:'DRAFT_ADVANCED'};
              resolve(Response.json(value,{status:response?200:409,headers:{'X-Workspace-Draft-Scope':scope}}));
            };
          });
        };`,scope,fixture.draft.introduction);
      await input(introduction,'等待恢复期间的修改');
      await click('.editor-pane .editor-save');
      await ready('return Boolean(window.j5SettleIntro);');
      introKey=await exec('return window.j5LateKey;');
      assert.ok(await exec('return localStorage.getItem(arguments[0]);',introKey));
      await input(introduction,baseline.introduction);
      await ready('return !document.querySelector(".dashboard-sidebar [data-unsaved-dot]");');
    }
    await section('profile');
    await field(profile,baseline.profile);
    await palette(baseline.palette,lost);
    const savedName='dialog[open] [data-site-section="profile"] [data-preview-value="name"]';
    const savedSource='dialog[open] .site-preview-toolbar select:has(option[value="saved"])';
    const savedLanguage='dialog[open] .site-preview-toolbar select:has(option[value="zh"])';
    const secondary=textOnly?await native.openTab('/dashboard/editor#profile'):undefined;
    if(secondary){
      await secondary.click('.dashboard-preview-button');
      await secondary.selectOption(savedLanguage,'zh');
      await secondary.selectOption(savedSource,'saved');
      await secondary.ready('return document.querySelector(arguments[0])?.textContent===arguments[1];',savedName,baseline.profile);
    }
    await exec('localStorage.setItem(arguments[0],JSON.stringify(arguments[1]));',pendingKey,pending);
    await history();
    await click('.history-important button');
    await click('dialog[open] .history-version-actions > button');
    await click('dialog[open] .history-confirm .dashboard-action-primary');
    if(lost){
      // A local clear must survive other sections reloading before Introduction.
      await ready('return Boolean([...document.querySelectorAll("dialog[open] [role=status]")].find(row=>/待核对|unconfirmed/.test(row.textContent)));');
      assert.deepEqual(await exec('return window.j5Restores;'),[]);
      await click('dialog[open] header > button');
      await section('introduction');
      await field(introduction,baseline.introduction);
      await input(introduction,edited);
      await ready('return Boolean(document.querySelector(".dashboard-sidebar [data-unsaved-dot]"));');
      await history();
      await click('.history-note button.dashboard-action');
      await ready('return !document.querySelector(".history-note button.dashboard-action");');
    }else{
      await ready('return Boolean([...document.querySelectorAll("dialog[open] [role=status]")].find(row=>/已恢复为私人草稿|Restored to a private draft/.test(row.textContent)));').catch(async error=>{
        console.error(await exec('return [...document.querySelectorAll("dialog[open] [role=status]")].map(row=>row.textContent);'));
        throw error;
      });
      await click('dialog[open] header > button');
    }
    if(secondary){
      await secondary.ready(`const status=document.querySelector('dialog[open] .site-preview-status [role="status"]');
        return /草稿或文件引用版本发生变化|The draft or its file references changed/.test(status?.textContent??'')
          &&!document.querySelector(arguments[0]);`,savedName);
      await secondary.click('dialog[open] .site-preview-retry');
      await secondary.ready('return document.querySelector(arguments[0])?.textContent===arguments[1];',savedName,saved.profile);
      await secondary.close();
    }
    assert.deepEqual(await exec('return window.j5Restores;'),[scope]);
    await section('profile');
    await field(profile,saved.profile);
    await palette(lost?'evergreen':saved.palette);
    assert.equal(await exec('return localStorage.getItem(arguments[0]);',pendingKey),null);
    await input(profile,'恢复后再次保存');
    await click('.editor-pane .editor-save');
    await ready('return !document.querySelector(arguments[0]);','.dashboard-sidebar a[href="#profile"] [data-unsaved-dot]');
    assert.equal(profileSaves.length,1);
    assert.notEqual(profileSaves[0].requestId,pending.requestId);
    await section('introduction');
    await field(introduction,lost?edited:saved.introduction);
    if(lateIntroduction){
      const locator=await exec('return localStorage.getItem(arguments[0]);',introKey);
      assert.ok(locator,'Introduction must retain its original marker until the late response is known');
      await exec('window.j5SettleIntro(arguments[0]);',mode);
      if(mode==='late-saved')await ready('return localStorage.getItem(arguments[0])===null;',introKey);
      else{
        await ready('return window.j5LateReplyProcessed===true;');
        assert.equal(await exec('return localStorage.getItem(arguments[0]);',introKey),locator);
      }
      await field(introduction,saved.introduction);
    }
    assert.equal(await exec('return window.j5Navigation'),marker);
    assert.equal(await exec('return Boolean(document.querySelector(".dashboard-sidebar [data-unsaved-dot]"))'),lost);
    await screenshot('j5-restore-'+kind+'-'+mode);
  });
  assert.deepEqual(restoreStatuses,lost?[503,200]:[200]);
  assert.equal(writes.length,1);
  assert.deepEqual(lookups,lost?[writes[0].requestId]:[]);
  console.log(JSON.stringify({kind,confirmedVia:lost?'original-receipt':'direct',introduction:true,
    profile:true,appearance:true,preservedLocalEdit:lost,savedOnRestoredRevision:true,...(lateIntroduction?{lateIntroduction:mode}:{}),
    ...(textOnly?{savedPreviewInvalidatedWithUnchangedFiles:true}:{}),isolatedSynthetic:true}));
}finally{
  try{if(server)assert.ok(await server.close());else await fixture?.miniflare.dispose();}
  finally{rmSync(root,{recursive:true});}
}
