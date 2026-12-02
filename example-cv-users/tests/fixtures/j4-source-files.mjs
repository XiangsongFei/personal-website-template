import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {assetMime} from '../../lib/assets/contract.ts';
import {nativeSealFingerprint} from '../../lib/assets/verifier-control.node.mjs';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {j4FileOperationKeys} from '../../scripts/j4/run-inputs.mjs';
import {j4RecoveryFence} from '../../scripts/j4/catalog-recovery.mjs';
import {prepareProjectFixtures} from '../../scripts/s49/project-image.mjs';
import {originalWriteObservationSql} from '../../scripts/s49/write-journal.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from './private-assets.mjs';
import {prepareJ4SourceProjects} from './j4-source-preview.mjs';

export async function verifyJ4SourceFiles({files,dispatch,credentials,foundation,run,complete,evidence,meter,persist,privateText=false,onSavedPreview,runInputs}){
  const {target,identity,database}=foundation;
  const alice=credentials.get('alice'),bob=credentials.get('bob');
  const [owner]=complete.owners;
  const origin='https://localhost:19441';
  const fence=j4RecoveryFence({run,identity,label:'source'});
  function sql(input,readOnly=true){
    meter.take({sql:1});
    return target.queryDatabase(database,`${readOnly?'BEGIN READ ONLY':'BEGIN'};\n${fence}\n${input}\n${readOnly?'ROLLBACK':'COMMIT'};`).trim();
  }
  const seed=privateText?undefined:prepareProjectFixtures(input=>sql(input,false),complete.owners);
  const documents=await Promise.all(['J4 Chinese CV V1','J4 English CV V1','J4 Chinese CV V2'].map(title=>fixturePdf(false,title)));
  const cases=[
    ['avatar','avatar-v1.png',fixturePng],
    ['image','project.png',fixturePng],
    ['pdf-zh','resume-zh-v1.pdf',Buffer.from(documents[0])],
    ['pdf-en','resume-en.pdf',Buffer.from(documents[1])],
    ['avatar','avatar-v2.png',fixtureReplacementPng],
    ['pdf-zh','resume-zh-v2.pdf',Buffer.from(documents[2])],
  ];
  const uploads=[],history=[];
  const operationKeys=runInputs&&j4FileOperationKeys(runInputs.fileKeys);
  const nextKey=kind=>operationKeys?operationKeys.next(kind):randomUUID();
  let active;
  await files.open({privateText,async beforeNativeCreate({actor,asset,lease}){
    const {requestId,sha256:checksum}=active;
    assert.equal(asset.requestId,requestId);
    assert.equal(asset.sha256,checksum);
    assert.equal(asset.siteId,owner.siteId);
    assert.equal(actor.uid,owner.uid);
    assert.equal(actor.sid,owner.sid);
    const intent=evidence.writeIntents.at(-1);
    assert.equal(intent.intent.requestId,requestId);
    assert.equal(intent.state,'in-flight');
    active.claim={assetId:asset.id,nativeTrace:lease.traceId,permit:asset.permitId};
    persist({pendingAsset:{requestId,assetId:asset.id,kind:active.kind,permit:asset.permitId}});
    const denied=await dispatch('/api/files/'+asset.id+'/content',{headers:alice});
    assert.equal(denied.status,404,'J4_PENDING_ASSET_DENIED '+active.kind);
    assert.match(denied.headers.get('cache-control'),/no-store/);
    await denied.body?.cancel();
  }});
  async function content(assetId,mime,bytes){
    const response=await dispatch('/api/files/'+assetId+'/content',{headers:alice});
    assert.equal(response.status,200,'J4_SOURCE_FILE_CONTENT');
    assert.equal(response.headers.get('content-type'),mime);
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
  async function observeReceipt(key,value){
    const response=await dispatch('/api/files/operations/'+key,{headers:alice});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),value);
    const recorded=evidence.writeIntents.at(-1);
    assert.equal(recorded.intent.requestId,key);
    return JSON.parse(sql(originalWriteObservationSql(recorded)));
  }
  async function upload(kind,name,bytes){
    const key=nextKey('uploads'),digest=sha256(bytes),mime=assetMime(kind);
    active={requestId:key,sha256:digest,kind};
    files.beginCase();
    const response=await dispatch('/api/files/upload',{method:'POST',headers:{...alice,origin,'content-type':mime,
      'x-asset-kind':kind,'x-request-id':key,'x-asset-name':encodeURIComponent(name)},body:bytes});
    const receipt=await response.json();
    assert.equal(response.status,200,'J4_SOURCE_UPLOAD '+name+' '+JSON.stringify(receipt));
    assert.ok(active.claim);
    const {assetId,nativeTrace,permit}=active.claim;
    assert.deepEqual(receipt,{assetId,requestId:key,state:'ready'});
    const row=await observeReceipt(key,receipt);
    assert.equal(row.assetId,assetId);
    assert.equal(row.sha256,digest);
    assert.equal(row.createTrace,nativeTrace);
    const seal=await nativeSealFingerprint({requestId:key,sha256:digest,permitId:permit,size:bytes.length},
      {requestId:row.createTrace,committedXid:row.committedXid},
      {requestId:row.verifyTrace,leaseId:row.verifyLeaseId,nativeVersion:row.nativeVersion});
    assert.equal(row.sealProofHash,seal);
    assert.notEqual(row.sealProofHash,digest);
    await content(assetId,mime,bytes);
    const deny=await dispatch('/api/files/'+assetId+'/content',{headers:bob});
    assert.equal(deny.status,404);
    await deny.body?.cancel();
    const verified={...row,kind,originalKey:key,ownerBytes:bytes.length,pendingDenied:true,otherSiteDenied:true};
    uploads.push(verified);
    persist({sealedUpload:verified});
    return assetId;
  }
  async function requestReference(slot,assetId,expectedRevision,requestId=nextKey('references')){
    files.beginCase();
    const response=await dispatch('/api/files/reference',{method:'POST',headers:{...alice,origin,'content-type':'application/json'},
      body:JSON.stringify({requestId,slot,assetId,expectedRevision})});
    return {response,requestId};
  }
  async function reference(slot,assetId){
    const basis=history.length;
    const {response,requestId}=await requestReference(slot,assetId,basis);
    const receipt=await response.json(), revision=basis+1;
    assert.equal(response.status,200,'J4_SOURCE_REFERENCE '+slot+' '+JSON.stringify(receipt));
    assert.deepEqual(receipt,{requestId,state:'ready',assetId,revision});
    assert.deepEqual(await observeReceipt(requestId,receipt),{assetId,revision});
    const row={siteId:owner.siteId,assetId,slot,requestId,revision,audit:true,receipt:true};
    persist({reference:row});
    history.push(row);
  }
  try{
    const text=privateText?await prepareJ4SourceProjects({files,dispatch,credentials,owners:complete.owners,persist,project:runInputs?.project}):undefined;
    const [aliceProject,bobProject]=seed??[text.aliceProject,text.bobProject];
    const project='project:'+aliceProject.project;
    const slots=['avatar',project,'pdf-zh','pdf-en','avatar','pdf-zh'];
    const ids=[];
    for(const [index,[kind,name,bytes]] of cases.entries()){
      const assetId=await upload(kind,name,bytes);
      ids.push(assetId);
      await reference(slots[index],assetId);
      if(text&&kind==='image')await text.preview({projectImage:uploads.at(-1),expectedRevision:1});
    }
    assert.equal(new Set(uploads.map(row=>row.nativeVersion)).size,cases.length);
    assert.equal(new Set(uploads.map(row=>row.permitId)).size,cases.length);
    for(const [slot,basis,status] of [['avatar',0,409],['project:'+bobProject.project,6,404]]){
      const assetId=slot==='avatar'?ids[0]:ids[1];
      const denied=await requestReference(slot,assetId,basis);
      assert.equal(denied.response.status,status,'J4_SOURCE_REFERENCE_REJECTION '+slot);
      await denied.response.body?.cancel();
      assert.equal(JSON.parse(sql(originalWriteObservationSql(evidence.writeIntents.at(-1)))),null);
      persist({rejectedReference:{requestId:denied.requestId,slot,status}});
    }
    if(runInputs){
      const first=history[0];
      const replay=await requestReference(first.slot,first.assetId,0,first.requestId);
      assert.equal(replay.response.status,200,'J4_SOURCE_REFERENCE_REPLAY_STATUS');
      const expected={requestId:first.requestId,state:'ready',assetId:first.assetId,revision:1};
      assert.deepEqual(await replay.response.json(),expected,'J4_SOURCE_REFERENCE_REPLAY');
      assert.deepEqual(await observeReceipt(first.requestId,expected),{assetId:first.assetId,revision:1});
      const anon=await dispatch('/api/files/'+ids[0]+'/content',{headers:{}});
      assert.equal(anon.status,401,'J4_SOURCE_ANONYMOUS_BYTES');
      assert.match(anon.headers.get('cache-control'),/no-store/);
      await anon.body?.cancel();
      persist({sourceReplay:{requestId:first.requestId,revision:1,anonymous:anon.status}});
    }
    const listing=await dispatch('/api/files',{headers:alice});
    assert.equal(listing.status,200);
    const catalog=await listing.json();
    assert.equal(catalog.siteId,owner.siteId);
    assert.equal(catalog.revision,history.length);
    assert.deepEqual(catalog.projectIds,[aliceProject.project]);
    assert.deepEqual(catalog.references,{avatar:ids[4],[project]:ids[1],'pdf-zh':ids[5],'pdf-en':ids[3]});
    await content(ids[0],'image/png',cases[0][2]);
    await content(ids[2],'application/pdf',cases[2][2]);
    await content(ids[3],'application/pdf',cases[3][2]);
    if(text){
      await text.revise();
      const model=await text.preview({projectImage:uploads[1],expectedRevision:2});
      await onSavedPreview?.(model);
    }
    // Final command simulates loss of acknowledgment. Reserve permits the original receipt only.
    const removed=await requestReference('avatar',null,history.length);
    assert.equal(removed.response.status,200);
    await removed.response.body?.cancel();
    const reconciled=await files.reconcile({code:'J4_FIXTURE_CLIENT_ACK_DISCARDED'});
    assert.equal(reconciled.state,'COMMITTED_ORIGINAL_KEY');
    assert.equal(reconciled.operation,'reference');
    assert.equal(reconciled.request,removed.requestId);
    assert.deepEqual(reconciled.database,{assetId:null,revision:7});
    history.push({siteId:owner.siteId,assetId:null,slot:'avatar',requestId:removed.requestId,revision:7,audit:true,receipt:true});
    assert.equal(meter.snapshot().normal.nativeCreates,cases.length);
    persist({confirmedUnlink:reconciled});
    operationKeys?.verifyComplete();
    return {uploads,history};
  }catch(error){
    if(meter.snapshot().phase==='normal')await files.reconcile(error);
    throw error;
  }
}
