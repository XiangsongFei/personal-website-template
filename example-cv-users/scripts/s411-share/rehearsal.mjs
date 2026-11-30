import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {Agent} from 'node:https';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {TEST_KEY,TEST_PASSWORD} from '../../tests/auth-fixture.mjs';
import {pdfShareFixture} from '../../tests/fixtures/pdf-share.mjs';
import {privateAssetsFixture} from '../../tests/fixtures/private-assets.mjs';
import {browserFileAuth} from '../s49/first-png.mjs';
import {openS49Browser} from '../s49/browser.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {createShareBudget} from './budget.mjs';
import {openShareBrowserSuite} from './browser.mjs';
import {createShareResponseAudit} from './response-audit.mjs';
import {hash,runShareScenarios} from './scenarios.mjs';
import {instantMicros,waitForServerExpiry} from './clock.mjs';
import {shareClients} from './wire.mjs';

export async function rehearseShare({output,save,targeted=false,finalEvidence=false,responseOnly=false,safariDownloadDirectory,
  recordCapture,proveStop=false}){
  const temp=mkdtempSync('/private/tmp/ecv-share-rehearsal-');
  const cleanup=[];
  const observations=[];
  const commands=[];
  const budget=createShareBudget({targeted,finalEvidence,responseOnly});
  const responseAudit=targeted||finalEvidence?createShareResponseAudit({recordCapture}):undefined;
  const bearerSecrets=new Set();
  const recordToken=token=>{bearerSecrets.add(token);responseAudit?.registerToken(token);responseAudit?.assertNoMatch();};
  const networkAudit=finalEvidence?responseAudit:undefined;
  let fixture,assets,offset=0,loseKey;
  const clock=()=>Date.now()+offset;
  const signal=new AbortController().signal;
  const nativeFiles=new Map();
  const denied=new Set();
  const observedSessions=new Map();
  const actorName=uid=>uid===fixture.auth.ids.A?'alice':'bob';
  const identity=name=>fixture.auth.ids[name==='alice'?'A':'B'];
  const uidMap=()=>[fixture.auth.ids.A,fixture.auth.ids.B];
  async function routeAssets(request,{auth,siteIds,files}){
    const pathname=new URL(request.url).pathname;
    const match=pathname.match(/^\/api\/files\/([a-f0-9-]+)\/content$/);
    const upload=pathname==='/api/files/upload';
    const reference=pathname==='/api/files/reference';
    const body=upload?Buffer.from(await request.clone().arrayBuffer()):undefined;
    budget.http('postgrest','s49_file_authority');
    budget.http('postgrest',upload?'s49_prepare_upload':reference?'s49_file_reference':match?'s49_file_ready':'s49_file_catalog',
      ...(upload?['workerPermits']:[]));
    if(upload){
      for(const route of ['s49_claim_upload','s49_claim_verify','s49_seal_upload'])budget.http('postgrest',route);
      budget.http('storage','create','storageCreates');
      budget.http('storage','versioned_read','storageOwnerReadsAndVerifierReads');
    }
    if(match){
      budget.http('postgrest','s49_file_read_lease');
      budget.http('storage','versioned_read','storageOwnerReadsAndVerifierReads');
    }
    if(!assets){
      const ids=[auth.ids.A,auth.ids.B];
      assets=privateAssetsFixture({auth,accounts:ids,siteIds:ids.map(id=>siteIds.get(id))});
    }
    const response=await assets.handle(request);
    if(upload&&response.ok){
      const result=await response.clone().json();
      const uid=auth.principal(request).id,site=assets.sites.get(uid),file=site.files.get(result.assetId);
      const item={site:site.siteId,siteId:site.siteId,asset:file.id,owner:uid,kind:file.kind,size:file.size,sha256:file.sha256,
        mime:'application/pdf',registryVersion:file.objectVersion,nativeVersion:file.objectVersion,objectVersion:file.objectVersion,
        sealDigest:hash('synthetic seal '+file.sha256),request:result.requestId,ready:'ready'};
      files.push({...item,id:file.id,name:file.name,bytes:body,state:'ready'});
      nativeFiles.set(file.id,item);
    }
    return response;
  }
  async function routeHistory(request,{auth,siteIds,events}){
    budget.http('postgrest','s410_read_history');
    const who=auth.principal(request);
    if(!who)return Response.json({code:'42501'},{status:403});
    const site=siteIds.get(who.id);
    const items=events.filter(e=>e.siteId===site).sort((a,b)=>instantMicros(a.occurredAt)<instantMicros(b.occurredAt)?1:
      instantMicros(a.occurredAt)>instantMicros(b.occurredAt)?-1:a.key.localeCompare(b.key)).map(({action,key,occurredAt})=>({id:'share-event:'+(key??randomUUID()),
      action:action+'-share',section:'files',at:occurredAt}));
    return Response.json({items,next:null});
  }
  const takeObservation=()=>budget.take('independentSqlObservations');
  const probe={
    asset(_actor,id){takeObservation();return nativeFiles.get(id);},
    share(name,key){
      takeObservation();
      const item=fixture.receipts.get(fixture.siteIds.get(identity(name))+key);
      if(!item)return null;
      const {row,action,changed,fingerprint}=item;
      if(!row)return {action,key,fingerprint};
      return {actor:name,action,changed,fingerprint,key,shareId:row.shareId,fileSha256:row.file.sha256,asset:row.file.id,
        version:row.file.nativeVersion,objectVersion:row.file.objectVersion,digest:row.digest,
        createdAt:row.createdAt,expiresAt:row.expiresAt,revokedAt:row.revokedAt};
    },
    reference(name){
      takeObservation();
      const site=assets.sites.get(identity(name));
      return {asset:site.references['pdf-en']??null,revision:site.revision};
    },
    counters(){
      takeObservation();
      return {links:fixture.records.size,shareEvents:fixture.events.length,published:0,snapshots:0,
        fileRefs:assets?[...assets.sites.values()].reduce((sum,site)=>sum+site.revision,0):0};
    },
    historyAudit(){
      takeObservation();
      return fixture.events.map(({siteId,...event})=>({...event,site:siteId}));
    },
    expiry(shareId){
      takeObservation();
      const row=fixture.records.get(shareId);
      const nowMs=clock();
      return {zone:'Asia/Shanghai',type:'timestamp with time zone',nowUs:String(BigInt(nowMs)*1000n),expiresUs:String(instantMicros(row.expiresAt)),
        at:new Date(nowMs).toISOString(),expiresAt:row.expiresAt,revoked:Boolean(row.revokedAt),
        ownerOpen:fixture.controls.ownerEnabled,readerOpen:fixture.controls.readerEnabled};
    },
    pauseForExpiry(milliseconds){offset+=milliseconds;},
    grant(kind,who){
      budget.take('specialtyGrants');
      if(kind==='share')fixture.controls.shareActors.add(identity(who));
    },
    async concurrent(_actor,send){
      takeObservation();
      return Promise.all([send(),send()]);
    },
    loseResponse(key){
      assert.equal(loseKey,undefined);
      loseKey=key;
      fixture.controls.lost=true;
    },
    protectedVersion(file){
      takeObservation();
      return {shareForeignKey:true,currentReference:assets.sites.get(identity(file.actor)).references['pdf-en'],
        oldVersionPresent:nativeFiles.has(file.id)};
    },
    unshareable(file){
      return [['pending PDF','pending','pdf-zh'],['failed PDF','failed','pdf-zh'],['wrong file type','ready','image']]
        .map(([label,state,kind])=>{
          const fixtureFile={...file,siteId:file.site,kind,state,id:randomUUID(),nativeVersion:randomUUID()};
          fixture.files.push(fixtureFile);
          return {label,file:fixtureFile};
        });
    },
    async holdRead(start){
      let unpause,entered;
      const pause=new Promise(resolve=>{unpause=resolve;});
      const arrival=new Promise(resolve=>{entered=resolve;});
      fixture.controls.afterRead=()=>{fixture.controls.afterRead=undefined;entered();return pause;};
      cleanup.push(unpause);
      const reading=start();
      reading.catch(()=>{});
      await Promise.race([arrival,reading.then(()=>{throw Error('REHEARSAL_READ_NOT_HELD');})]);
      return {reading,release:unpause};
    },
    serverUtc(){takeObservation();return new Date(clock()).toISOString();},
    awaitExpiry(at){
      return waitForServerExpiry(at,{observe(){takeObservation();return new Date(clock()).toISOString();},
        pause(milliseconds){offset+=milliseconds;}});
    },
    async rollbackReceipt(key,operation){
      fixture.controls.rollbackKey=key;
      try{return await operation();}
      finally{delete fixture.controls.rollbackKey;}
    },
    async leaks(secrets,audit){
      takeObservation();
      const saved=JSON.stringify([...fixture.records.values()].map(({digest,shareId})=>({digest,shareId})));
      for(const token of secrets)assert.ok(!saved.includes(token),'rehearsal token persistence');
      const workerResponses=await audit?.scan(secrets);
      if(workerResponses){
        assert.ok(workerResponses.browsers.chrome&&workerResponses.browsers.safari,'Expected Chrome and Safari responses');
        assert.deepEqual(workerResponses.matches,[]);
      }
      return {tokensChecked:secrets.size,synthetic:true,workerResponses};
    },
    async security({http,unaffected,expect,verifyAccountSwitch,targeted:matrix}){
      if(matrix)expect(await http.list('bob',undefined,{warm:true}),200,'owner valid before qualification expiry');
      denied.add(identity('bob'));
      const qualification=expect(await http.list('bob',undefined,matrix?{warm:true}:{}),403,'independently blocked qualification');
      if(matrix)assert.equal(qualification.reusedSocket,true);
      if(matrix)denied.delete(identity('bob'));
      if(matrix)expect(await http.list('alice',undefined,{warm:true}),200,'owner valid before parent revoke');
      denied.add(identity('alice'));
      const parent=expect(await http.list('alice',undefined,matrix?{warm:true}:{}),403,'parent failed');
      if(matrix)assert.equal(parent.reusedSocket,true);
      expect(await http.recipient(unaffected.token,{method:'HEAD',warm:true}),200,'recipient unaffected');
      if(matrix){
        expect(await http.list('bob'),200,'owner valid before Session expiry');
        fixture.auth.expireSession(observedSessions.get(identity('bob')));
        expect(await http.list('bob'),401,'expired owner session');
        denied.add(identity('bob'));
      }
      await verifyAccountSwitch();
      fixture.controls.readerEnabled=false;
      const reply=expect(await http.recipient(unaffected.token,{method:'HEAD',warm:true}),404,'gate closed');
      return {recipient:reply.status,bob:403,alice:403};
    },
  };
  try{
    const local=await openS49UsersWorker({root:temp,auth:{publishableKey:TEST_KEY},budget,share:{},responseAudit,
      recordHttp:event=>observations.push(event),recordDispatched(){},makeRuntime(options){
        const creating=pdfShareFixture({origin:options.bindings.USERS_APP_ORIGIN,
          recipientOrigin:options.bindings.USERS_PDF_SHARE_ORIGIN,withNativeScenario:true,budget,routeAssets,routeHistory,clock,
          observeCommand:row=>commands.push(row),observeActor:actor=>observedSessions.set(actor.id,actor.sid)});
        return {ready:creating.then(async value=>{
          fixture=value;
          fixture.controls.shareActors=new Set();
          fixture.controls.blocked=denied;
          return fixture.mf.ready;
        }),dispose:async()=>{await (await creating).mf.dispose();},
        dispatchFetch:async(target,init)=>(await creating).mf.dispatchFetch(target,init)};
      }});
    cleanup.push(async()=>assert.ok(await local.close()));
    const screenshots=join(output,'screenshots');
    mkdirSync(screenshots,{mode:0o700});
    const chrome=await openS49Browser({kind:'chrome',origin:local.origin,evidence:screenshots,clipboard:true,networkAudit});
    cleanup.push(()=>chrome.close());
    const bob=await openS49Browser({kind:'chrome',origin:local.origin,networkAudit});
    cleanup.push(()=>bob.close());
    await chrome.login({email:'user-a@example.invalid',password:TEST_PASSWORD});
    await bob.login({email:'user-b@example.invalid',password:TEST_PASSWORD});
    const headers={alice:await browserFileAuth(local.origin,chrome),bob:await browserFileAuth(local.origin,bob),anonymous:{}};
    const agent=new Agent({keepAlive:true,maxSockets:2});
    cleanup.push(()=>agent.destroy());
    const http=shareClients({origin:local.origin,recipientOrigin:local.shareOrigin,headersFor:actor=>headers[actor],agent});
    const browser=await openShareBrowserSuite({origin:local.origin,recipientOrigin:local.shareOrigin,chromeOwner:chrome,
      root:temp,output,screenshots,cleanupTasks:cleanup,signal,save,commands,safariDownloadDirectory,finalEvidence:finalEvidence&&!responseOnly,
      networkAudit,recordToken,accountSwitch:{
        scope:headers.alice['x-workspace-draft-scope'],bob:{email:'user-b@example.invalid',password:TEST_PASSWORD},permit(){},
      }});
    budget.open(Date.now()+20*60_000);
    await runShareScenarios({http,probe,browser,save,guard(){},targeted,finalEvidence,responseOnly,signal,responseAudit,bearerSecrets,
      finishBrowsers:()=>Promise.all([chrome.close(),bob.close()]),
      afterFirstBrowser:proveStop?()=>assert.fail('S411_EXPECTED_REHEARSAL_STOP'):undefined});
    assert.equal(proveStop,false,'The stop rehearsal must reach the injected assertion');
    assert.ok(observations.filter(event=>event.recipient).every(event=>!event.accountCookie));
    for(const key of ['totalProtectedHttp','originalKeyReads','independentSqlObservations']){
      const cap=budget.snapshot();
      assert.ok(cap.used[key]<cap.limits[key]-cap.reserve[key]);
    }
    let pretend=Date.now();
    const stopCase=createShareBudget({now:()=>pretend});
    stopCase.open(pretend+100);
    pretend+=101;
    assert.throws(()=>stopCase.take('shareCreates'),/SHARE_BUSINESS_WINDOW_ENDED/);
    stopCase.reconcile();
    assert.throws(()=>stopCase.take('shareRevokes'),/SHARE_WRITE_FROZEN/);
    stopCase.http('worker','share_receipt','originalKeyReads');
    stopCase.close();
    stopCase.take('independentSqlObservations');
    save('stopRehearsal',{deadlineBlocked:true,writeBlocked:true,reconcileOriginalAllowed:true,closeObservationAllowed:true,
      actors:uidMap().map(actorName)});
    await wait(20);
  }catch(error){
    if(!proveStop||error.code!=='ERR_ASSERTION'||error.message!=='S411_EXPECTED_REHEARSAL_STOP')throw error;
    budget.reconcile();
    assert.throws(()=>budget.take('shareCreates'),/SHARE_WRITE_FROZEN/);
    save('stopAfterFirstBrowser',{injectedAssertionVerified:true,writesFrozen:true});
  }finally{
    budget.close();
    const cleaned=[];
    for(const operation of cleanup.reverse()){
      try{await operation();cleaned.push({status:'fulfilled'});}
      catch{cleaned.push({status:'rejected'});}
    }
    rmSync(temp,{recursive:true});
    save('budget',budget.snapshot());
    save('workerObservations',observations);
    save('rehearsalCleanup',{synthetic:true,resources:cleaned.map(result=>result.status)});
    if(proveStop){
      const partial=await responseAudit.scanAfterStop(bearerSecrets);
      if(partial)save('stoppedResponseAudit',partial);
    }
    assert.ok(cleaned.every(result=>result.status==='fulfilled'),'rehearsal cleanup');
  }
}
