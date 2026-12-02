import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {freeLocalPort} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {publicationFixture} from './publication-rpc.mjs';
import {runtime} from '../runtime.mjs';

export async function verifyJ5BrowserMetadata({root,sql,execute,publicRead,evidence,playwright}) {
  const sessions=new Map();
  const sessionIds=new Set();
  const projects=sampleText('projects');
  const observed=[];
  const checks=[];
  let firstVersion,publication;
  mkdirSync(evidence,{recursive:true,mode:0o700});
  const listenPort=await freeLocalPort();
  const origin='https://localhost:'+listenPort;
  let fixture,gateway,closed=false;
  try {
    fixture=await publicationFixture({origin,combined:true,assetAccess:false,
      seedDraft(draft){
        const section=draft.sections.find(row=>row.section==='projects');
        section.content=structuredClone(projects);
        section.revision=1;
      },
      onLogin(email,reply){
        const claims=JSON.parse(Buffer.from(reply.access_token.split('.')[1],'base64url'));
        sessions.set(email,claims.session_id);
        sessionIds.add(claims.session_id);
      },
      makeRuntime:options=>runtime({...options,bindings:{...options.bindings,USERS_J5_METADATA_MODE:'candidate',
        USERS_J6_OWNER_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
        serviceBindings:{...options.serviceBindings,USERS_J5_METADATA_RPC:async request=>{
          const actor=fixture.auth.principal(request);
          const {target,action,command}=await request.json();
          const resource=new URL(request.url).pathname.slice('/rpc/'.length);
          assert.ok(['j5_owner_appearance','j5_owner_method_pairs','j5_owner_site_version','j5_owner_private_restore'].includes(resource)&&actor);
          const value=execute(target,action,command,actor.id,actor.sid,resource);
          observed.push({action,resource,revision:value.snapshot?.revision??value.revision});
          return Response.json(value);
        },USERS_J6_OWNER_RPC:async request=>{
          const actor=fixture.auth.principal(request);
          assert.equal(new URL(request.url).pathname,'/rpc/j6_owner_release');
          assert.ok(actor);
          const {target,view_key,command}=await request.json();
          const value=execute(target,view_key,command,actor.id,actor.sid,'j6_owner_release');
          observed.push({action:view_key,resource:'j6_owner_release',revision:value.revision??value.receipt?.pointer.revision});
          return Response.json(value);
        },USERS_J6_PUBLIC_RELEASE:async request=>{
          const {hostname}=await request.json();
          try{return Response.json(publicRead(hostname));}
          catch{return new Response(null,{status:404});}
        }},
      }),
    });
    sql(fixture.siteA,fixture.auth.ids.A,projects);
    gateway=await openS49UsersWorker({root,listenPort,auth:{publishableKey:TEST_KEY},budget:{http(){}},
      recordHttp(){},recordDispatched(){},makeRuntime:()=>fixture.miniflare});
    for(const [kind,palette] of [['chrome','evergreen'],['safari','indigo']]){
      const port=kind==='safari'?await freeLocalPort():undefined;
      await withJ3Browser({kind,origin,evidence,port,root,
        tools:{safari:{path:'/usr/bin/safaridriver'},playwright:{path:playwright}}},async browser=>{
        const appearance='/dashboard/editor?preview=appearance';
        const save='dialog[open] .site-preview-retry';
        await browser.login({email:'user-a@example.invalid',password:TEST_PASSWORD});
        await browser.native.navigate(appearance);
        await browser.ready('return Boolean(document.querySelector(arguments[0])?.disabled);',save);
        const selector='dialog[open] .site-preview-palette:has(input[value="'+palette+'"])';
        await browser.ready('return Boolean(document.querySelector(arguments[0]));',selector);
        await browser.native.pointerClick(selector);
        await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',save);
        await browser.native.pointerClick(save);
        await browser.ready('return document.querySelector(arguments[0])?.disabled===true;',save);
        await browser.ready('return document.querySelector("dialog[open] [data-preview-palette]")?.dataset.previewPalette===arguments[0];',palette);
        await browser.screenshot('j5-saved-appearance');
        await browser.native.reload();
        await browser.ready('return document.querySelector("dialog[open] [data-preview-palette]")?.dataset.previewPalette===arguments[0];',palette);
        await browser.screenshot('j5-reloaded-appearance');
        const sid=sessions.get('user-a@example.invalid');
        assert.ok(sid);
        assert.equal(execute(fixture.siteA,'read',null,fixture.auth.ids.A,sid,'j5_owner_appearance').appearance.palette,palette);
        const appearanceRevision=observed.filter(row=>row.action==='save'&&row.resource==='j5_owner_appearance').at(-1).revision;
        await browser.native.navigate('/dashboard/editor#projects');
        await browser.ready('return Boolean(document.querySelector(".record-title"));');
        const methodSelect='.editor-pane .record-fields:not([hidden]) fieldset.editor-fields:has(select.site-preview-control)';
        if(!(await browser.exec('return Boolean(document.querySelector(arguments[0])||document.querySelector(".record-fields:not([hidden]) .method-pair"));',methodSelect)))
          await browser.native.pointerClick('.record-list > li:first-child .record-title');
        const order=kind==='chrome'?'zh':'en';
        const [project]=projects.entries;
        const readPairs=()=>execute(fixture.siteA,'read',null,fixture.auth.ids.A,sid,'j5_owner_method_pairs');
        if(order==='zh'){
          await browser.ready('return document.querySelectorAll(arguments[0]+" select").length>=2;',methodSelect);
          await browser.exec(`const choices=[...document.querySelectorAll(arguments[0]+" select")].slice(0,2);
            choices.forEach(select=>{select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}));});`,methodSelect);
          await browser.ready('return document.querySelector(arguments[0]+" button")?.disabled===false;',methodSelect);
          await browser.native.pointerClick(methodSelect+' button');
        }else{
          await browser.ready('return !!document.querySelector(".record-fields:not([hidden]) .method-pair");');
          assert.equal(readPairs().pairs[0].projectId,project.id);
          const unlink='.record-fields:not([hidden]) .method-pair > button.dashboard-action-text';
          await browser.native.pointerClick(unlink);
        }
        const target='.editor-note > button[data-j5-confirm-pair]';
        await browser.ready(`const action=[...document.querySelectorAll('.editor-note > button')].find(button=>
          ['Save method pairs','保存方法配对'].includes(button.textContent.trim())&&!button.disabled);
          if(!action)return false;
          action.setAttribute('data-j5-confirm-pair','');
          return true;`);
        await browser.native.pointerClick(target);
        const pairRevision=order==='zh'?1:2;
        for(let i=0;i<50&&readPairs().revision!==pairRevision;i++)await new Promise(resolve=>setTimeout(resolve,100));
        const paired=readPairs();
        assert.equal(paired.revision,pairRevision);
        if(order==='zh'){
          assert.deepEqual({...paired.pairs[0],id:undefined},{id:undefined,projectId:project.id,
            zhMethodId:project.methods.zh[0].id,enMethodId:project.methods.en[0].id});
        }else assert.deepEqual(paired.pairs,[]);
        await browser.screenshot('j5-saved-method-pair');
        await browser.native.navigate('/dashboard/history');
        await browser.ready('return Boolean(document.querySelector(".history-tabs button:nth-child(2)"));');
        await browser.native.pointerClick('.history-tabs button:nth-child(2)');
        const create='.history-version-heading > button';
        await browser.ready('return Boolean(document.querySelector(arguments[0]));',create);
        await browser.native.pointerClick(create);
        await browser.ready('return Boolean(document.querySelector("dialog[open] .history-create input"));');
        const name=kind+' stored portfolio';
        await browser.native.pointerClick('dialog[open] .history-create input');
        await browser.native.typeKeys(name);
        await browser.ready('return document.querySelector("dialog[open] .history-create input")?.value===arguments[0];',name);
        await browser.native.pointerClick('dialog[open] .history-create button');
        await browser.ready(`return !document.querySelector('dialog[open]')&&
          Array.from(document.querySelectorAll('.history-important strong')).some(row=>row.textContent===arguments[0]);`,name);
        const versions=execute(fixture.siteA,'list',null,fixture.auth.ids.A,sid,'j5_owner_site_version');
        const entry=versions.items.find(item=>item.name===name);
        assert.ok(entry);
        const detail=execute(fixture.siteA,'version',{id:entry.id},fixture.auth.ids.A,sid,'j5_owner_site_version');
        assert.equal(detail.basis.appearance,appearanceRevision);
        assert.equal(detail.basis.methodPairs,pairRevision);
        await browser.ready(`const row=Array.from(document.querySelectorAll('.history-important strong'))
          .find(item=>item.textContent===arguments[0]);if(!row)return false;
          row.closest('button').dataset.j5NamedProof='';return true;`,name);
        await browser.native.pointerClick('[data-j5-named-proof]');
        await browser.ready('return !!document.querySelector("dialog[open] .history-version-actions");');
        await browser.screenshot('j5-named-version');
        const pick='.history-dialog[open] .history-filter-menu .media-menu-trigger';
        await browser.native.pointerClick(pick);
        const compared=kind==='chrome'?['当前已保存草稿','Current saved draft']:['chrome stored portfolio'];
        const option='.history-dialog[open] button[data-j5-compare]';
        await browser.ready(`const choice=Array.from(document.querySelectorAll('dialog[open] .history-filter-menu button'))
          .find(item=>arguments[0].includes(item.textContent.trim())&&item.getClientRects().length);
          if(!choice)return false;
          choice.dataset.j5Compare='';return true;`,compared);
        await browser.native.pointerClick(option);
        await browser.ready('return Boolean(document.querySelector("dialog[open] .history-comparison"));');
        await browser.screenshot('j5-version-comparison');
        let restored=false;
        if(kind==='chrome')firstVersion=entry;
        else{
          await browser.native.pointerClick('dialog[open] header > button');
          await browser.ready(`const row=Array.from(document.querySelectorAll('.history-important strong'))
            .find(item=>item.textContent===arguments[0]);if(!row)return false;
            row.closest('button').dataset.j5RestoreProof='';return true;`,firstVersion.name);
          await browser.native.pointerClick('[data-j5-restore-proof]');
          await browser.ready('return document.querySelector("dialog[open] .history-version-actions > button")?.disabled===false;');
          await browser.native.pointerClick('dialog[open] .history-version-actions > button');
          const confirm='dialog[open] .history-confirm button.dashboard-action-primary';
          await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',confirm);
          await browser.native.pointerClick(confirm);
          await browser.ready(`return Array.from(document.querySelectorAll('dialog[open] [role=status]')).some(row=>
            ['已恢复为私人草稿。','Restored to a private draft.'].includes(row.textContent));`);
          const current=execute(fixture.siteA,'current',null,fixture.auth.ids.A,sid,'j5_owner_site_version');
          assert.equal(current.material.appearance.palette,'evergreen');
          assert.equal(current.material.methodPairs.length,1);
          assert.equal(current.basis.appearance,appearanceRevision+1);
          assert.equal(current.basis.methodPairs,pairRevision+1);
          await browser.screenshot('j5-private-draft-restored');
          restored=true;
        }
        const publicOrigin='https://browser.sites.example.test';
        const status=()=>execute(fixture.siteA,'status',null,fixture.auth.ids.A,sid,'j6_owner_release');
        if(kind==='safari'){
          assert.deepEqual(status(),publication);
          assert.equal((await fixture.miniflare.dispatchFetch(publicOrigin)).status,200);
        }
        await browser.native.navigate('/dashboard/editor?preview=publication');
        const action=kind==='chrome'?'publish':'withdraw';
        if(action==='publish'){
          await browser.ready(`return Array.from(document.querySelectorAll('#j6-saved-version option'))
            .some(option=>option.value===arguments[0]);`,entry.id);
          await browser.exec(`const list=document.querySelector('#j6-saved-version');
            list.value=arguments[0];list.dispatchEvent(new Event('change',{bubbles:true}));`,entry.id);
        }
        const actionSelector='button[data-publication-action="'+action+'"]';
        await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',actionSelector);
        await browser.native.pointerClick(actionSelector);
        const approval='dialog.publication-review[open] input[type=checkbox]';
        await browser.ready('return Boolean(document.querySelector(arguments[0]));',approval);
        await browser.native.pointerClick(approval);
        const confirm='dialog.publication-review[open] button.dashboard-action-primary';
        await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',confirm);
        await browser.native.pointerClick(confirm);
        await browser.ready(`return Array.from(document.querySelectorAll('.publication-panel [role=status]')).some(row=>
          ['持久回执已确认。','The durable receipt is confirmed.'].includes(row.textContent));`);
        const actual=status();
        if(action==='publish'){
          assert.equal(actual.revision,1);
          assert.equal(actual.sourceVersionId,entry.id);
          assert.ok(actual.snapshotId);
          const publicResult=await fixture.miniflare.dispatchFetch(publicOrigin);
          assert.equal(publicResult.status,200);
          assert.equal(Object.keys((await publicResult.json()).sections).length,10);
          publication=actual;
        }else{
          assert.equal(actual.revision,2);
          assert.equal(actual.snapshotId,null);
          assert.equal((await fixture.miniflare.dispatchFetch(publicOrigin)).status,404);
        }
        await browser.screenshot('j6-actual-'+action);
        checks.push({kind,appearanceRevision,palette,savedAndReloaded:true,pairRevision,namedVersion:entry.id,
          compared:kind==='chrome'?'current saved draft':'previous named version',restored,publication:action});
      });
    }
    assert.equal(sessionIds.size,2);
    for(const resource of ['j5_owner_appearance','j5_owner_method_pairs'])
      assert.deepEqual(observed.filter(row=>row.action==='save'&&row.resource===resource).map(row=>row.revision),[1,2]);
  }finally{
    if(gateway)closed=await gateway.close();
    else if(fixture){await fixture.miniflare.dispose();closed=true;}
    else closed=true;
    writeFileSync(join(evidence,'appearance-browser-receipt.json'),JSON.stringify({checks,observed,closed},null,2)+'\n');
    assert.ok(closed);
  }
}
