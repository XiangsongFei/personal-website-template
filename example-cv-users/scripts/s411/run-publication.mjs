import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {introductionPath,parseSaveReceipt,prepareIntroduction,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,textCommandDigest,textSections} from '../../lib/editor/resume-text.ts';
import {publicationPath} from '../../lib/publication/model.ts';
import {openS49Browser} from '../s49/browser.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';
import {callPublicationOutbox,runPublicationOutbox} from './outbox-flow.mjs';
import {openPublicationReceiver} from './outbox-receiver.mjs';
import {publicationBrowser} from './publication-browser.mjs';
import {observePublication,publicationFixtures,verifyDurableTimeline,verifyPublicationSnapshot} from './publication-state.mjs';

export const initialText={zh:'甲站已保存的第一版简介',en:'Alice first saved introduction'};
export const changedText={zh:'甲站已保存的第二版简介',en:'Alice updated saved introduction'};
export const bobText={zh:'乙站独立保存的简介',en:'Bob independent saved introduction'};
export const draftMarker='甲站浏览器未保存文字';
const expectedPublic=(text,names={zh:'',en:''})=>Object.fromEntries(['zh','en'].map(
  lang=>[lang,{name:names[lang],introduction:text[lang]}],
));

export function publicationClient({origin,workerFetch}){
  return async (actor,path,{body,scope=actor?.scope,headers={}}={})=>{
    const response=await workerFetch(origin+path,{
      method:body===undefined?'GET':'POST',headers:{...headers,
        ...(actor?{Cookie:actor.cookies.map(cookie=>cookie.name+'='+cookie.value).join('; ')}:{}),
        ...(scope?{[workspaceScopeHeader]:scope}:{}),
        ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    const raw=await response.text();
    return {status:response.status,value:raw?JSON.parse(raw):null,headers:response.headers};
  };
}

export async function savePublicationText(send,actor,text){
  const before=await send(actor,introductionPath);
  assert.equal(before.status,200,JSON.stringify(before.value));
  const attempt=prepareIntroduction(before.value,text,crypto.randomUUID());
  const after=await send(actor,introductionPath,{body:attempt.body});
  assert.equal(after.status,200,JSON.stringify(after.value));
  const intro=await parseSaveReceipt(after.value,attempt);
  assert.ok(intro);
  assert.deepEqual(intro.record.translations,text);
  return intro;
}

async function saveAllSections(send,actor){
  const inputs=publicationFixtures();
  const sections={};
  for(const section of textSections){
    const command={siteId:actor.site,section,requestId:crypto.randomUUID(),expectedRevision:0,content:inputs[section]};
    const response=await send(actor,resumeTextPath+'/save',{body:command});
    assert.equal(response.status,200,JSON.stringify({section,code:response.value?.code}));
    const {snapshot,requestId,digest,state}=response.value;
    assert.equal(state,'saved');
    assert.equal(requestId,command.requestId);
    assert.equal(digest,await textCommandDigest(command));
    assert.deepEqual(snapshot,{siteId:actor.site,section,revision:1,content:inputs[section]});
    sections[section]={revision:1,content:inputs[section]};
  }
  return sections;
}

function commandFor(status,action,extra={}){
  return {action,requestId:crypto.randomUUID(),publicationRevision:status.revision,
    ...(action==='publish'?{expected:status.savedBasis,snapshotId:null}:{}),...extra};
}

function durableReceipt(result,action,actor){
  assert.equal(result.status,200,JSON.stringify(result.value));
  assert.equal(result.value.state,'confirmed');
  const {receipt}=result.value;
  assert.equal(receipt.requestId,action.requestId);
  assert.equal(receipt.siteId,actor.site);
  assert.equal(receipt.pointer.revision,action.publicationRevision+Number(receipt.changed));
  return receipt;
}

export async function runPublication({a,b,origin,root,stageDir,witness,phase,mark,report,sql,obs,checkDenial,
  publicIngress,transport,workerFetch,charge,availablePort,start,stop,freeze,gate,holdPublicationSite,publicationRollback,bindHistoricalFiles}){
  const send=publicationClient({origin,workerFetch});
  const snapshots=actor=>observePublication(obs,actor.site);
  const status=async (actor,expects)=>{
    const reply=await send(actor,publicationPath);
    assert.equal(reply.status,200,JSON.stringify(reply.value));
    assert.equal(reply.value.siteId,actor.site);
    if(expects)assert.equal(reply.value.status,expects);
    return reply.value;
  };
  const outcome=(actor,command,{receipt=false,site=actor.site,scope}={})=>send(actor,
    publicationPath+(receipt?'/receipt':''),{body:{siteId:site,command},scope});
  const publish=(actor,command)=>outcome(actor,command).then(result=>durableReceipt(result,command,actor));
  const publicRead=async (host,wanted,expected,options)=>{
    const response=await publicIngress.read(host+'.sites.example.test',options);
    if(response.status!==wanted&&response.ok&&wanted!==200)throw Object.assign(Error('S411_UNAUTHORIZED_PUBLIC_RESULT'),{securityStop:true});
    assert.equal(response.status,wanted,host);
    for(const header of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control']){
      if(wanted===421&&header!=='cache-control')continue;
      assert.equal(response.headers.get(header),'no-store');
    }
    assert.equal(response.headers.get('set-cookie'),null);
    assert.equal(response.headers.get('etag'),null);
    if(expected){
      const value=await response.json();
      const safe=Object.keys(value).sort().join(',')==='en,zh'&&['en','zh'].every(
        locale=>value[locale]&&Object.keys(value[locale]).sort().join(',')==='introduction,name',
      );
      if(!safe)throw Object.assign(Error('S411_PUBLIC_FIELDS_EXCEED_ALLOWLIST'),{securityStop:true});
      assert.deepEqual(value,expected);
    }
    else assert.equal(await response.text(),'');
  };
  async function record(name,value){
    writeFileSync(join(stageDir,name+'.json'),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
  }
  function stageBrowser(kind){witness.currentBrowser=kind;report();}
  function leaveBrowser(){delete witness.currentBrowser;report();}
  async function confirmConcurrent(desktop,compare){
    const barrier=await holdPublicationSite(a.site);
    let competitor,waiters;
    try{
      transport.competeNext(a.site,({command})=>{
        competitor=outcome(a,compare(command));
        return competitor;
      });
      await desktop.confirm();
      waiters=await barrier.observeWaiters();
    }finally{await barrier.release();}
    assert.ok(competitor);
    return {reply:await competitor,waiters};
  }

  phase('S4.11-ten-text-sources');
  const immutableA={sections:await saveAllSections(send,a),introduction:await savePublicationText(send,a,initialText)};
  const metadataCount=bindHistoricalFiles(a,immutableA.sections.projects.content.entries[0].id);
  assert.ok(metadataCount>0);
  const initialA=await status(a,'unpublished'),initialB=await status(b,'unpublished');
  assert.deepEqual(Object.values(initialA.savedBasis),Array(10).fill(1));
  assert.equal(initialA.verifiedOrigin,'https://alice.sites.example.test');
  assert.equal(initialB.verifiedOrigin,'https://bob.sites.example.test');
  await publicRead('alice',404);
  await publicRead('bob',404);
  await publicRead('unbound',404);
  await publicRead('inactive',404);
  await publicRead('alice',421,undefined,{headers:{Host:'bob.sites.example.test'}});
  mark('ten saved native text sources, credentials and closed per-site publication',{revisions:initialA.savedBasis});

  const evidence=join(stageDir,'screenshots');
  mkdirSync(evidence,{mode:0o700});
  const safariPort=await availablePort();
  const safariDriver='http://127.0.0.1:'+safariPort;
  const safari=start('/usr/bin/safaridriver',['-p',String(safariPort)],{});
  let chrome;
  try{
    phase('S4.11-Safari-real');
    let alive=false;
    for(let tries=0;tries<35&&!alive;tries++){
      try{alive=(await fetch(safariDriver+'/status',{signal:AbortSignal.timeout(500)})).ok;}
      catch{/* Verify the dedicated native listener before opening the browser. */}
      if(!alive)await wait(75);
    }
    assert.equal(alive,true);
    stageBrowser('safari');
    const engine=await openS49Browser({kind:'safari',origin,evidence,safariDriver});
    const mobile=publicationBrowser(engine,'safari');
    try{
      await mobile.session(b);
      await mobile.open();
      await mobile.status('未发布');
      await mobile.review('publish');
      await mobile.confirm();
      await mobile.confirmed();
      await mobile.status('已发布');
      await publicRead('bob',200,expectedPublic({zh:'',en:''}));
      const first=snapshots(b);
      assert.equal(first.pointer.revision,1);
      assert.equal(first.snapshots.length,1);
      const updatedIntro=await savePublicationText(send,b,bobText);
      await mobile.reloadStatus();
      await mobile.status('有待发布变化');
      await publicRead('bob',200,expectedPublic({zh:'',en:''}));
      await mobile.review('update',{saved:bobText.zh});
      await mobile.confirm();
      await mobile.confirmed();
      await mobile.status('已发布');
      await publicRead('bob',200,expectedPublic(bobText));
      const updated=snapshots(b);
      assert.equal(updated.pointer.revision,2);
      assert.equal(updated.snapshots.at(-1).basis.introduction,updatedIntro.revision);
      await mobile.review('withdraw');
      await mobile.confirm();
      await mobile.confirmed();
      await mobile.status('已撤回');
      await publicRead('bob',404);
      await mobile.history({activity:'更新了网站发布',revision:2,text:bobText.zh});
      const stopped=snapshots(b);
      assert.deepEqual(stopped.pointer,{revision:3,snapshotId:null});
      assert.deepEqual(stopped.snapshots,updated.snapshots);
      verifyDurableTimeline(stopped);
      await record(witness.synthetic?'safari-offline':'safari-real',stopped);
      mark('Safari native publication, update, withdrawal and immutable history',{browser:engine.native.info});
    }finally{
      await engine.close();
      leaveBrowser();
    }

    phase('S4.11-Chrome-real');
    await publish(b,commandFor(await status(b,'withdrawn'),'publish'));
    await publicRead('bob',200,expectedPublic(bobText));
    const bobVisible=snapshots(b);
    stageBrowser('chrome');
    chrome=await openS49Browser({kind:'chrome',origin,evidence});
    const desktop=publicationBrowser(chrome,'chrome');
    await desktop.session(a);
    await desktop.open({dirty:draftMarker});
    await desktop.status('未发布');
    await desktop.review('publish',{saved:initialText.zh});
    transport.loseNextReply(a.site);
    const duplicate=await confirmConcurrent(desktop,command=>command);
    await desktop.unknown();
    const lost=transport.pending();
    assert.equal(lost.length,1);
    const firstSubmission=transport.submission(lost[0].digest);
    assert.equal(firstSubmission.revision,0);
    await desktop.recover();
    assert.equal(transport.pending().length,0);
    await desktop.status('已发布');
    leaveBrowser();
    const first=snapshots(a);
    assert.equal(first.pointer.revision,1);
    assert.equal(first.receipts.length,1);
    assert.equal(first.fileReferences,metadataCount);
    verifyPublicationSnapshot(first.snapshots[0],immutableA);
    verifyDurableTimeline(first);
    const repeated=durableReceipt(duplicate.reply,firstSubmission.command,a);
    assert.deepEqual(repeated.pointer,first.pointer);
    mark('same-key concurrent requests share one durable effect',{databaseWaiters:duplicate.waiters});
    assert.deepEqual(snapshots(a),first);
    const changedReplay={...firstSubmission.command,publicationRevision:1};
    assert.equal((await outcome(a,changedReplay,{receipt:true})).status,409);
    const names={zh:'甲站合成履历',en:'Alice synthetic portfolio'};
    await publicRead('alice',200,expectedPublic(initialText,names));
    await record('alice-first-orig-key',first);

    const newer={...immutableA,introduction:await savePublicationText(send,a,changedText)};
    const preUpdate=await status(a,'pending-update');
    assert.notDeepEqual(preUpdate.savedBasis,initialA.savedBasis);
    await publicRead('alice',200,expectedPublic(initialText,names));

    stageBrowser('chrome');
    await desktop.open({dirty:draftMarker});
    await desktop.status('有待发布变化');
    await desktop.savedPreview(changedText.zh);
    await desktop.review('update',{saved:changedText.zh});
    const stale=await confirmConcurrent(desktop,()=>commandFor(preUpdate,'publish',{expected:initialA.savedBasis}));
    assert.equal(stale.reply.status,409);
    mark('different keys and stale draft cannot displace the newer publication',{databaseWaiters:stale.waiters});
    await desktop.confirmed();
    await desktop.status('已发布');
    await desktop.publishedPreview(changedText);
    await desktop.assertDraft(draftMarker);
    leaveBrowser();
    const updated=snapshots(a);
    assert.equal(updated.pointer.revision,2);
    assert.deepEqual(updated.snapshots[0],first.snapshots[0]);
    verifyPublicationSnapshot(updated.snapshots[1],newer);
    verifyDurableTimeline(updated);
    await publicRead('alice',200,expectedPublic(changedText,names));
    const beforeRollback=await status(a,'published');
    const rolledBack=commandFor(beforeRollback,'withdraw');
    const rolledBackResponse=await publicationRollback(a,rolledBack);
    const attempted=rolledBackResponse.value?.receipt;
    assert.equal(rolledBackResponse.status,200);
    assert.equal(rolledBackResponse.rolledBack,true);
    assert.equal(rolledBackResponse.digest,attempted?.digest);
    assert.deepEqual(attempted.pointer,{revision:3,snapshotId:null});
    assert.deepEqual(snapshots(a),updated);
    const missing=await outcome(a,rolledBack,{receipt:true});
    assert.deepEqual([missing.status,missing.value],[200,{state:'unknown'}]);
    mark('native transaction rollback left no pointer, receipt, audit or Outbox effects',{requestId:rolledBack.requestId});

    stageBrowser('chrome');
    await desktop.review('withdraw');
    await desktop.confirm();
    await desktop.confirmed();
    await desktop.status('已撤回');
    await desktop.screenshot('withdrawn');
    leaveBrowser();
    const withdrawn=snapshots(a);
    assert.deepEqual(withdrawn.pointer,{revision:3,snapshotId:null});
    assert.deepEqual(withdrawn.snapshots,updated.snapshots);
    assert.equal(withdrawn.fileReferences,metadataCount);
    verifyDurableTimeline(withdrawn);
    await publicRead('alice',404,undefined,{headers:{'If-None-Match':'"previous-local-version"'}});
    await publicRead('bob',200,expectedPublic(bobText));
    assert.equal(obs('SELECT to_json(public_read_enabled) FROM site_private.text_publication_runtime;'),true);
    mark('Chrome ten-section immutable snapshots, confirmed original key and independent per-site withdrawal',{
      firstMaterialSha256:first.snapshots[0].materialSha256,updatedMaterialSha256:updated.snapshots[1].materialSha256,
      retainedFileMetadata:withdrawn.fileReferences});

    phase('S4.11-native-outbox');
    sql('UPDATE site_private.text_publication_runtime SET outbox_enabled=true;');
    const receiver=await openPublicationReceiver({root,journal:stageDir,take:()=>charge({http:1,loopback:1})});
    try{
      const call=callPublicationOutbox(sql,charge,entry=>{(witness.outbox??=[]).push(entry);report();});
      const rows=await runPublicationOutbox({call,receiver,events:{
        old:withdrawn.outbox[0],retry:withdrawn.outbox[1],current:withdrawn.outbox[2],discardedReply:bobVisible.outbox.at(-1),
      },observe:ids=>obs(`SELECT coalesce(json_agg(to_jsonb(o)),'[]') FROM site_private.publication_outbox o
        WHERE o.id IN (${ids.map(id=>"'"+id+"'").join(',')});`),received:id=>{
        assert.ok(existsSync(join(stageDir,'outbox-'+id+'.json')));
        return JSON.parse(readFileSync(join(stageDir,'outbox-'+id+'.json')));
      }});
      await record('outbox-independent',rows);
      mark('native S3.6 Outbox and two loopback transmissions incl terminal UNKNOWN');
    }finally{
      await receiver.close();
      sql('UPDATE site_private.text_publication_runtime SET outbox_enabled=false;');
    }

    phase('S4.11-republish-history');
    const afterWithdraw=await status(a,'withdrawn');
    const keep=await publish(a,commandFor(afterWithdraw,'publish',{snapshotId:first.pointer.snapshotId,snapshotBasis:initialA.savedBasis}));
    assert.equal(keep.pointer.revision,4);
    assert.equal(keep.pointer.snapshotId,first.pointer.snapshotId);
    const republished=snapshots(a);
    assert.deepEqual(republished.snapshots,withdrawn.snapshots);
    verifyDurableTimeline(republished);
    await publicRead('alice',200,expectedPublic(initialText,names));
    stageBrowser('chrome');
    await desktop.history({activity:'重新发布',revision:4,text:initialText.zh});
    leaveBrowser();
    await record(witness.synthetic?'chrome-offline':'chrome-real',republished);
    mark('Chrome confirmed historical republish and immutable activity',{browser:chrome.native.info});

    phase('S4.11-qualification');
    assert.equal((await send(null,publicationPath)).status,401);
    assert.equal((await send(b,publicationPath,{scope:a.scope})).status,409);
    assert.equal((await outcome(b,firstSubmission.command,{receipt:true,site:a.site})).status,403);
    checkDenial('ecv_s3_internal_api_login','SET ROLE authenticated; SELECT * FROM site_private.s411_snapshot_text LIMIT 1;');
    const fake=await send(b,'/api/sites/history/version/publication:1');
    assert.equal(fake.status,200);
    assert.equal(JSON.stringify(fake.value).includes(initialText.zh),false);
    assert.equal((await send(a,'/api/files')).status,404);
    sql(`UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp() WHERE owner_sid='${a.sid}';`);
    assert.equal((await send(a,'/api/sites/history/activity')).status,403);
    await status(a,'pending-update');
    const saved=await send(a,resumeTextPath+'/projects');
    assert.equal(saved.status,200);
    assert.equal(saved.value.siteId,a.site);
    gate(false);
    assert.equal((await send(a,publicationPath)).status,503);
    sql('UPDATE site_private.text_publication_runtime SET public_read_enabled=false;');
    await publicRead('alice',404);
    await publicRead('bob',404);
    gate(true);
    await status(a,'pending-update');

    const beforeExpiry=obs(`SELECT json_build_object('opened',opened_at,'expires',expires_at)
      FROM site_private.s411_publication_grants WHERE owner_sid='${a.sid}';`);
    for(const value of Object.values(beforeExpiry))assert.match(value,/^\d{4}-\d{2}-\d{2}T[0-9.:+\-Z]+$/);
    sql(`UPDATE site_private.s411_publication_grants SET opened_at=clock_timestamp()-interval '2 minutes',
      expires_at=clock_timestamp()-interval '1 minute' WHERE owner_sid='${a.sid}';`);
    assert.equal((await send(a,publicationPath)).status,403);
    const failed=await outcome(a,commandFor(await status(b,'published'),'withdraw'));
    assert.equal(failed.status,403);
    assert.equal((await send(a,resumeTextPath+'/projects')).status,200);
    assert.deepEqual(snapshots(a),republished);
    stageBrowser('chrome');
    await desktop.open();
    await desktop.status('没有当前站点的发布资格');
    await desktop.screenshot('expired-publication-grant');
    leaveBrowser();

    sql(`UPDATE site_private.s411_publication_grants
      SET opened_at='${beforeExpiry.opened}',expires_at='${beforeExpiry.expires}' WHERE owner_sid='${a.sid}';`);
    await status(a,'pending-update');
    sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
      WHERE id='${a.grant}';`);
    assert.equal((await send(a,publicationPath)).status,403);
    const reasons=obs(`SELECT json_build_object('nativeSessionStillValid',(SELECT not_after>clock_timestamp()
      FROM auth.sessions WHERE id='${a.sid}'),'grantRevoked',(SELECT revoked_at IS NOT NULL
      FROM site_private.business_session_grants WHERE id='${a.grant}'),'independentPublicationStillValid',
      (SELECT revoked_at IS NULL AND expires_at>clock_timestamp() FROM site_private.s411_publication_grants WHERE owner_sid='${a.sid}'));`);
    assert.deepEqual(reasons,{nativeSessionStillValid:true,grantRevoked:true,independentPublicationStillValid:true});

    stageBrowser('chrome');
    await desktop.logout();
    await desktop.session(b);
    await desktop.websiteStatus('已发布');
    await desktop.screenshot('changed-account');
    leaveBrowser();
    sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${b.sid}';`);
    assert.ok([401,403].includes((await send(b,publicationPath)).status));
    const qualifiedExpired=obs(`SELECT json_build_object('expired',(SELECT not_after<clock_timestamp() FROM auth.sessions WHERE id='${b.sid}'),
      'grantCurrent',(SELECT revoked_at IS NULL AND expires_at>clock_timestamp() FROM site_private.business_session_grants WHERE id='${b.grant}'),
      'publicationCurrent',(SELECT revoked_at IS NULL AND expires_at>clock_timestamp() FROM site_private.s411_publication_grants WHERE owner_sid='${b.sid}'));`);
    assert.deepEqual(qualifiedExpired,{expired:true,grantCurrent:true,publicationCurrent:true});
    assert.deepEqual(snapshots(a),republished);
    const ended=snapshots(b);
    assert.deepEqual(ended.events,bobVisible.events);
    assert.deepEqual(ended.snapshots,bobVisible.snapshots);
    assert.deepEqual(ended.receipts,bobVisible.receipts);
    assert.equal(witness.upstream.some(entry=>entry.reusedSocket),true);
    gate(false);
    sql('UPDATE site_private.text_publication_runtime SET public_read_enabled=false;');
    await publicRead('alice',404);
    await publicRead('bob',404);
    assert.equal(transport.pending().length,0);
    mark('real Owner, session and grant separation, warm requests, role denial and emergency public closure');
    witness.publicationFlowPassed=true;report();
  }catch(error){
    if(witness.stage==='S4.11-qualification')error.securityStop=true;
    leaveBrowser();
    const drained=await transport.freezeAndDrain();
    witness.publicationDispatchesDrained=drained;
    if(!drained)error.securityStop=true;
    const pending=transport.pending();
    if(pending.length||!drained)freeze();
    if(pending.length){
      phase('reconcile');
      for(const item of pending){
        const original=transport.original(item.digest);
        const actor=[a,b].find(owner=>owner.sid===original?.scope.sid&&owner.site===item.site);
        if(!actor)continue;
        try{
          const receipt=await outcome(actor,original.command,{receipt:true});
          (witness.reconciliation??=[]).push({requestId:item.requestId,status:receipt.status,state:receipt.value?.state??'unknown'});
        }catch(reason){
          (witness.reconciliation??=[]).push({requestId:item.requestId,state:'unknown',failure:reason.name});
        }
      }
      report();
    }
    if(witness.reconciliation?.some(entry=>entry.state!=='confirmed'))error.securityStop=true;
    throw error;
  }finally{
    leaveBrowser();
    try {await chrome?.close();}
    finally {
      await stop(safari);
      assert.equal(await localSocketClosed({host:'127.0.0.1',port:safariPort}),true);
    }
  }
}
