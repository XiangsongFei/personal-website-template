import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createShareToken,shareFingerprint,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {syntheticResume} from '../../tests/fixtures/pdf-share.mjs';
import {compareInstants,instantMicros,waitForTrustedEpoch} from './clock.mjs';

export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export const pdfSpecs=[
  ['alice','pdf-zh','本机中文简历.pdf','Chinese résumé'],
  ['alice','pdf-en','Local resume v1.pdf','English résumé one'],
  ['alice','pdf-en','Local resume v2.pdf','English résumé two'],
  ['bob','pdf-en','Bob separate resume.pdf','Separate résumé'],
];

function expect(response,status,label){
  assert.equal(response.status,status,label);
  assert.match(response.headers['cache-control']??'',/\bno-store\b/,label+' cache');
  return response;
}
function json(response,status,label){return expect(response,status,label).json();}
function receipt(response,input,changed=true){
  const data=json(response,200,'share '+input.action);
  assert.deepEqual({state:data.state,key:data.key,action:data.action,changed:data.changed},
    {state:'committed',key:input.key,action:input.action,changed});
  assert.ok(data.share?.shareId);
  return data.share;
}
function compareShareRecords(actual,expected){
  const {createdAt,expiresAt,revokedAt,...details}=actual;
  const {createdAt:expectedCreated,expiresAt:expectedExpiry,revokedAt:expectedRevoked,...expectedDetails}=expected;
  assert.deepEqual(details,expectedDetails);
  compareInstants(createdAt,expectedCreated,'Creation time');
  compareInstants(expiresAt,expectedExpiry,'Expiry time');
  if(revokedAt===null||expectedRevoked===null)assert.equal(revokedAt,expectedRevoked);
  else compareInstants(revokedAt,expectedRevoked,'Revocation time');
}
const readHeaders=response=>Object.fromEntries(['cache-control','referrer-policy','content-type','content-disposition',
  'x-content-type-options','accept-ranges','x-robots-tag'].map(key=>[key,response.headers[key]??null]));

export async function runShareScenarios({http,probe,browser,save,guard,targeted=false,finalEvidence=false,responseOnly=false,signal,responseAudit,
  finishBrowsers,bearerSecrets=new Set(),afterFirstBrowser}){
  const files=[], intents=new Map();
  guard(intents);
  const claimant=async (file,expiry,memo)=>{
    const token=createShareToken();
    bearerSecrets.add(token);
    const input={action:'create',key:randomUUID(),assetId:file.id,version:file.nativeVersion,digest:await tokenDigest(token),expiry,memo};
    return {token,input,actor:file.actor,file};
  };
  const committed=async (candidate,response)=>{
    const {actor,input,file}=candidate;
    const share=receipt(response,input);
    bearerSecrets.add(candidate.token);
    assert.deepEqual([share.id,share.version,share.name],[file.id,file.nativeVersion,file.name]);
    const record=await probe.share(actor,input.key);
    assert.equal(record.shareId,share.shareId);
    assert.equal(record.version,file.nativeVersion);
    assert.equal(record.objectVersion,file.objectVersion);
    assert.equal(record.fileSha256,file.sha256);
    assert.equal(record.digest,input.digest);
    assert.equal(record.fingerprint,await shareFingerprint(input));
    assert.deepEqual([record.asset,record.actor,record.action,record.changed],[file.id,actor,'create',true]);
    compareInstants(record.createdAt,share.createdAt,'Creation time');
    compareInstants(record.expiresAt,share.expiresAt,'Expiry time');
    if(input.expiry.minutes)assert.equal(instantMicros(share.expiresAt)-instantMicros(share.createdAt),BigInt(input.expiry.minutes)*60_000_000n);
    if(input.expiry.at)compareInstants(share.expiresAt,input.expiry.at,'Calendar expiry');
    save('shareReceipt-'+input.key,record);
    return {...candidate,share,record};
  };
  const submit=async candidate=>{
    const fingerprint=await shareFingerprint(candidate.input);
    intents.set(candidate.input.key,{actor:candidate.actor,key:candidate.input.key,fingerprint});
    const response=await http.submit(candidate.actor,candidate.input);
    if(response.status<500)intents.delete(candidate.input.key);
    return response;
  };
  const create=async(file,expiry,memo)=>{
    const candidate=await claimant(file,expiry,memo);
    return committed(candidate,await submit(candidate));
  };
  async function checkBytes(link,{warm=false}={}){
    const read=expect(await http.recipient(link.token,{warm}),200,'pinned recipient bytes');
    assert.deepEqual(read.bytes,link.file.bytes);
    assert.equal(read.headers['x-content-type-options'],'nosniff');
    assert.equal(read.headers['referrer-policy'],'no-referrer');
    assert.equal(read.headers['accept-ranges'],'none');
    assert.equal(read.headers['content-type'],'application/pdf');
    assert.match(read.headers['content-disposition'],/^attachment;/);
    assert.equal(read.headers.etag,undefined);
    assert.equal(read.headers['set-cookie'],undefined);
    assert.equal(headerLeaks(read,link.token),false);
    return read;
  }
  async function reference(actor,file,expectedRevision){
    const input={requestId:randomUUID(),slot:'pdf-en',assetId:file?.id??null,expectedRevision};
    const data=json(await http.owner(actor,'/api/files/reference',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify(input)}),200,'file reference');
    assert.deepEqual([data.requestId,data.state,data.revision],[input.requestId,'ready',expectedRevision+1]);
    const current=await probe.reference(actor);
    assert.equal(current.asset,file?.id??null);
    assert.equal(current.revision,data.revision);
    return data.revision;
  }

  // V2 is uploaded after the V1 link serves actual bytes, so the replacement
  // test cannot be satisfied by a seeded reference or a recirculated response.
  async function prepare(index){
    const [actor,kind,name,title]=pdfSpecs[index];
    const bytes=Buffer.from(await syntheticResume(title,'S4.11-SHARE'));
    const key=randomUUID();
    const response=await http.owner(actor,'/api/files/upload',{method:'POST',headers:{
      'x-asset-kind':kind,'x-asset-name':encodeURIComponent(name),'x-request-id':key,'content-type':'application/pdf'},body:bytes});
    const ready=json(response,200,'real file upload and seal');
    assert.deepEqual([ready.state,ready.requestId],['ready',key]);
    const proof=await probe.asset(actor,ready.assetId,key);
    assert.deepEqual([proof.asset,proof.request,proof.kind,proof.mime,proof.size,proof.sha256,proof.ready],
      [ready.assetId,key,kind,'application/pdf',bytes.length,hash(bytes),'ready']);
    assert.equal(proof.nativeVersion,proof.registryVersion);
    assert.match(proof.sealDigest,/^[a-f0-9]{64}$/);
    const read=expect(await http.owner(actor,'/api/files/'+ready.assetId+'/content'),200,'private owner bytes');
    assert.deepEqual(read.bytes,bytes);
    assert.equal(read.headers['content-type'],'application/pdf');
    const result={...proof,id:ready.assetId,name,actor,bytes};
    files.push(result);
    save('files',files.map(entry=>Object.fromEntries(Object.entries(entry).filter(([field])=>field!=='bytes'))));
    return result;
  }
  function headerLeaks(reply,token){
    return JSON.stringify(reply.headers).includes(token)||JSON.stringify(reply.headers).includes('users-site-assets-private');
  }

  if(responseOnly){
    await runResponseEvidence({http,probe,browser,save,prepare,committed,checkBytes,bearerSecrets,responseAudit,finishBrowsers,
      afterFirstBrowser});
    assert.equal(intents.size,0);
    save('scenario',{pass:true,files:files.length,finalEvidence:true,responseOnly:true});
    return;
  }
  if(finalEvidence){
    await runFinalEvidence({probe,browser,save,prepare,committed,checkBytes,bearerSecrets,responseAudit,finishBrowsers});
    assert.equal(intents.size,0);
    save('scenario',{pass:true,files:files.length,finalEvidence:true});
    return;
  }
  if(targeted){
    await runRemainingAcceptance({http,probe,browser,save,prepare,create,committed,checkBytes,bearerSecrets,signal,responseAudit});
    assert.equal(intents.size,0);
    save('scenario',{pass:true,files:files.length,targeted:true});
    return;
  }

  const initial=await probe.counters();
  assert.deepEqual([initial.links,initial.shareEvents,initial.published],[0,0,0]);
  const zh=await prepare(0);
  const en=await prepare(1);
  const bob=await prepare(3);
  expect(await http.list('alice'),403,'file grant alone cannot manage shares');
  await probe.grant('history','alice');
  expect(await http.list('alice'),403,'history grant alone cannot manage shares');
  await probe.grant('publication','bob');
  expect(await http.list('bob'),403,'publication grant alone cannot manage shares');
  expect(await http.list('anonymous'),401,'anonymous Owner list');
  expect(await http.owner('anonymous','/api/files'),401,'anonymous private file directory');
  const wrong=expect(await http.list('bob',{'x-workspace-draft-scope':'0'.repeat(64)}),409,'wrong workspace scope');
  assert.equal(wrong.bytes.length,0);
  expect(await http.owner('bob','/api/files/'+en.id+'/content'),404,'other owner file bytes');
  await probe.grant('share','alice');
  await probe.grant('share','bob');
  const [aliceList,bobList]=await Promise.all([http.list('alice'),http.list('bob')]);
  assert.deepEqual(json(aliceList,200,'Alice PDF list').assets.map(file=>file.id).sort(),[zh.id,en.id].sort());
  assert.deepEqual(json(bobList,200,'Bob PDF list').assets.map(file=>file.id),[bob.id]);
  save('qualification',{fileOnly:403,historyOnly:403,publicationOnly:403,wrongScope:409,crossSiteBytes:404});

  const page=expect(await http.recipientPage(),200,'anonymous recipient page');
  assert.equal(page.headers['referrer-policy'],'no-referrer');
  assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(page.headers['x-robots-tag'],/noindex/);
  expect(await http.recipient(),404,'missing bearer');
  expect(await http.recipient('invalid'),404,'invalid bearer');
  expect(await http.recipient(createShareToken()),404,'unknown bearer');
  const beforeReference=await reference('alice',en,0);

  const short=await create(zh,{minutes:1},'short expiry');
  expect(await http.recipient(short.token,{method:'HEAD'}),200,'before trusted expiry');
  const chinese=await create(zh,{minutes:10080},'Chinese 7 day shortcut');
  assert.equal(chinese.file.id,zh.id);
  const originalBrowser=await browser.create('chrome',en,{minutes:360,memo:'Chrome English V1'});
  const original=await committed(originalBrowser,originalBrowser.response);
  const chromeRead=await browser.receive('chrome',original,{locale:'zh'});
  assert.deepEqual(chromeRead,{bytes:en.bytes.length,sha256:en.sha256,name:en.name});
  await browser.receive('chrome',chinese,{locale:'zh',previewOnly:true});
  const parallel=await claimant(zh,{minutes:2880},'same key concurrency custom days');
  const fingerprint=await shareFingerprint(parallel.input);
  intents.set(parallel.input.key,{actor:'alice',key:parallel.input.key,fingerprint});
  const two=await probe.concurrent('alice',()=>http.submit('alice',parallel.input));
  assert.equal(two.length,2);
  const custom=await committed(parallel,two[0]);
  compareShareRecords(receipt(two[1],parallel.input),custom.share);
  intents.delete(parallel.input.key);
  const conflict=await http.submit('alice',{...parallel.input,memo:'different content same key'});
  expect(conflict,409,'same key different normalized digest');
  compareShareRecords(json(await http.receipt('alice',{key:parallel.input.key,fingerprint}),200,'original key again').share,custom.share);
  const nativeBefore=await checkBytes(original,{warm:true});
  expect(await http.recipient(original.token,{method:'HEAD',warm:true}),200,'pinned metadata');
  expect(await http.recipient(original.token,{headers:{range:'bytes=0-10'},warm:true}),416,'range denied before native bytes');
  const alteredToken=(original.token[0]==='A'?'B':'A')+original.token.slice(1);
  expect(await http.recipient(alteredToken),404,'one-byte token change');
  await checkBytes(original,{warm:true});
  save('recipientHeaders',readHeaders(nativeBefore));

  const en2=await prepare(2);
  assert.notEqual(en.nativeVersion,en2.nativeVersion);
  assert.notEqual(en.sha256,en2.sha256);
  await browser.replaceReference('chrome',en2);
  assert.deepEqual(await probe.reference('alice'),{asset:en2.id,revision:beforeReference+1});
  await checkBytes(original,{warm:true});
  const safariLink=await browser.create('safari',en2,{memo:'Safari calendar',calendar:true});
  const replacement=await committed(safariLink,safariLink.response);
  const safariRead=await browser.receive('safari',replacement,{locale:'en'});
  assert.deepEqual(safariRead,{bytes:en2.bytes.length,sha256:en2.sha256,name:en2.name});
  await checkBytes(replacement);
  assert.deepEqual(await probe.protectedVersion(en),{shareForeignKey:true,currentReference:en2.id,oldVersionPresent:true});
  await reference('alice',null,beforeReference+1);
  await checkBytes(original);
  await checkBytes(replacement);
  save('pinnedVersions',{original:{id:en.id,version:en.nativeVersion,sha256:en.sha256},
    replacement:{id:en2.id,version:en2.nativeVersion,sha256:en2.sha256},referenceRemoved:true});

  const bo=await create(bob,{minutes:43200},'Bob 30 day shortcut');
  const lost=await claimant(zh,{minutes:1440},'one day, response lost');
  const beforeLost=await probe.counters();
  await probe.loseResponse(lost.input.key);
  assert.deepEqual(json(await submit(lost),503,'withheld response'),{state:'unknown',key:lost.input.key});
  const lookup={key:lost.input.key,fingerprint:await shareFingerprint(lost.input)};
  const recovered=await committed(lost,await http.receipt('alice',lookup));
  intents.delete(lost.input.key);
  compareShareRecords(json(await http.receipt('alice',{...lookup,settle:true}),200,'committed operation wins settlement').share,recovered.share);
  const afterLost=await probe.counters();
  assert.equal(afterLost.links-beforeLost.links,1);
  assert.equal(afterLost.shareEvents-beforeLost.shareEvents,1);
  assert.equal(JSON.stringify(await probe.share('alice',lost.input.key)).includes(lost.token),false);
  save('lostResponse',{key:lookup.key,shareId:recovered.share.shareId,persistent:true,newKeySent:false,response:503});
  const rollback={action:'revoke',key:randomUUID(),shareId:bo.share.shareId};
  const rollbackFingerprint=await shareFingerprint(rollback);
  const preRollback=await probe.counters();
  const failed=await probe.rollbackReceipt(rollback.key,()=>http.submit('bob',rollback));
  expect(failed,400,'forced atomic receipt rollback');
  assert.deepEqual(await probe.counters(),preRollback);
  assert.equal(await probe.share('bob',rollback.key),null);
  await checkBytes(bo);
  const fenced={key:rollback.key,fingerprint:rollbackFingerprint};
  assert.equal(json(await http.receipt('bob',fenced),200,'rollback key remains uncommitted').state,'unknown');
  assert.equal(json(await http.receipt('bob',{...fenced,settle:true}),200,'explicitly fence uncommitted rollback').state,'abandoned');
  assert.deepEqual(json(await http.submit('bob',rollback),200,'late same-key request fenced'),{key:rollback.key,state:'abandoned'});
  assert.deepEqual(await probe.counters(),preRollback);
  save('rollback',{key:rollback.key,initialRollback:400,afterFence:'abandoned',activeOriginalStillReadable:true});

  const bad=await claimant(zh,{at:'2000-01-01T00:00:00.000Z'},'past expiry');
  expect(await submit(bad),400,'past UTC instant');
  const high=await claimant(zh,{minutes:129601},'above configured limit');
  expect(await submit(high),400,'above configured limit');
  const invalid=await claimant(zh,{at:'2040-02-30T02:15:00.000Z'},'invalid calendar date');
  expect(await submit(invalid),400,'invalid calendar date');
  const invalidLookup={key:bad.input.key,fingerprint:await shareFingerprint(bad.input)};
  assert.equal(json(await http.receipt('alice',invalidLookup),200,'never committed key').state,'unknown');
  assert.equal(json(await http.receipt('alice',{...invalidLookup,settle:true}),200,'settle uncommitted key').state,'abandoned');
  assert.equal((await probe.share('alice',bad.input.key)).action,'abandon');

  const deniedBefore=await probe.counters();
  for(const {label,file} of [
    {label:'wrong version',file:{...en,nativeVersion:randomUUID()}},
    {label:'other tenant file',file:{...bob,actor:'alice'}},
    ...await probe.unshareable(zh),
  ]){
    const impossible=await claimant(file,{minutes:60},label);
    expect(await submit(impossible),404,label);
  }
  const denyRevoke={action:'revoke',key:randomUUID(),shareId:original.share.shareId};
  expect(await http.submit('bob',denyRevoke),404,'Bob cannot revoke Alice share');
  expect(await http.submit('alice',{...denyRevoke,key:randomUUID(),shareId:bo.share.shareId}),404,'Alice cannot revoke Bob share');
  assert.deepEqual(await probe.counters(),deniedBefore);

  const warm=await checkBytes(original,{warm:true});
  assert.equal(warm.reusedSocket,true,'real reused recipient connection');
  const revoke={action:'revoke',key:randomUUID(),shareId:original.share.shareId};
  const {reading,release}=await probe.holdRead(()=>http.recipient(original.token,{warm:true}));
  const firstRevoke=await browser.revoke('chrome',original);
  assert.equal(firstRevoke.revokedAt!==null,true);
  assert.equal(firstRevoke.shareId,original.share.shareId);
  release();
  expect(await reading,410,'revocation wins before admission');
  const repeat={...revoke,key:firstRevoke.revokeKey};
  assert.ok((await probe.share('alice',repeat.key)).revokedAt);
  const replay=receipt(await http.submit('alice',repeat),repeat);
  compareInstants(replay.revokedAt,firstRevoke.revokedAt,'Idempotent revocation time');
  const secondRevoke={...revoke,key:randomUUID()};
  compareShareRecords(receipt(await http.submit('alice',secondRevoke),secondRevoke,false),replay);
  const paths=[];
  for(const params of [{},{method:'HEAD'},{headers:{range:'bytes=0-4'}},{headers:{'if-none-match':'*'}}]){
    const read=expect(await http.recipient(original.token,{...params,warm:true}),410,'new read after revoke');
    assert.equal(read.bytes.length,0);
    paths.push({status:read.status,reusedSocket:read.reusedSocket});
  }
  await browser.revoked('chrome',original);
  await checkBytes(bo);
  await checkBytes(custom);
  await browser.revoke('safari',replacement);
  await browser.revoked('safari',replacement);
  save('revocation',{first:firstRevoke.revokeKey,delayedRead:410,subsequent:paths,duplicateChanged:false,otherShareUnaffected:true});

  const boundary=await probe.awaitExpiry(short.record.expiresAt);
  const ended=await http.recipient(short.token,{method:'HEAD',warm:true});
  save('trustedExpiry',{createdAt:short.record.createdAt,expiresAt:short.record.expiresAt,
    boundary,now:await probe.serverUtc(),http:ended.status});
  expect(ended,410,'server expiry reached');

  const history=json(await http.owner('alice','/api/sites/history/activity'),200,'independent history entrypoint');
  const actions=history.items.filter(row=>['create-share','revoke-share'].includes(row.action)).map(row=>row.action);
  assert.ok(actions.includes('create-share')&&actions.includes('revoke-share'));
  assert.ok(!JSON.stringify(history).includes(chinese.token));
  await browser.history();
  const switchAccount=await browser.prepareAccountSwitch(chinese.file.name,
    {key:chinese.input.key,fingerprint:await shareFingerprint(chinese.input)});
  const beforeSecurity=await probe.counters();
  assert.equal(beforeSecurity.published,0);
  async function verifyAccountSwitch(){
    const switched=await switchAccount();
    const oldOwner=expect(await http.list('alice'),401,'old Owner session after browser logout');
    const recipient=expect(await http.recipient(chinese.token,{method:'HEAD',warm:true}),200,'recipient after Owner logout');
    save('accountSwitch',{...switched,oldOwnerStatus:oldOwner.status,recipientStatus:recipient.status});
  }
  save('security',await probe.security({http,unaffected:chinese,expect,verifyAccountSwitch}));
  assert.deepEqual(await probe.counters(),beforeSecurity);
  save('tokenLeakAudit',await probe.leaks(bearerSecrets));
  save('history',{actions,unchangedWebsite:true,audit:beforeSecurity.shareEvents});
  assert.equal(intents.size,0);
  save('scenario',{pass:true,files:files.length});
}

async function runFinalEvidence({probe,browser,save,prepare,committed,checkBytes,bearerSecrets,responseAudit,finishBrowsers}){
  const before=await probe.counters();
  await probe.grant('share','alice');
  await probe.grant('history','alice');
  const file=await prepare(1);
  const links=[];
  for(const kind of ['chrome','safari']){
    const candidate=await browser.create(kind,file,{days:1,memo:'Download verification '+kind});
    links.push(await committed(candidate,candidate.response));
  }
  const [chrome,safari]=links;
  const expected={name:file.name,sha256:file.sha256,bytes:file.bytes.length};
  await checkBytes(safari);
  assert.deepEqual(await browser.receive('chrome',chrome,{locale:'zh'}),expected);
  const revokes=[];
  const revoke=async(kind,link)=>{
    const result=await browser.revoke(kind,link);
    const independent=await probe.share('alice',result.revokeKey);
    save('revokeComparison-'+kind,{originalKey:result.revokeKey,shareId:link.share.shareId,
      browserUtc:result.revokedAt,postgresUtc:independent?.revokedAt??null});
    assert.deepEqual([independent.action,independent.shareId],['revoke',link.share.shareId]);
    compareInstants(independent.revokedAt,result.revokedAt,'Revocation time');
    revokes.push(result);
  };
  assert.deepEqual(await browser.receive('safari',safari,
    {locale:'en',revoke:()=>revoke('chrome',safari)}),expected);
  await revoke('safari',chrome);
  await browser.revoked('chrome',chrome);
  for(const kind of ['chrome','safari'])await browser.history(kind);
  const after=await probe.counters();
  assert.deepEqual([after.links-before.links,after.shareEvents-before.shareEvents,after.published,after.snapshots],
    [2,4,before.published,before.snapshots]);
  const audit=await probe.historyAudit();
  assert.deepEqual(audit.map(row=>row.key).sort(),[...links.map(link=>link.input.key),...revokes.map(row=>row.revokeKey)].sort());
  save('history',{events:audit.length,unchangedWebsite:true});
  await completeResponseAudit({probe,save,bearerSecrets,responseAudit,finishBrowsers});
}

async function runResponseEvidence({http,probe,browser,save,prepare,committed,checkBytes,bearerSecrets,responseAudit,finishBrowsers,afterFirstBrowser}){
  const before=await probe.counters();
  await probe.grant('share','alice');
  await probe.grant('history','alice');
  const file=await prepare(1);
  const candidate=await browser.create('chrome',file,{days:1,memo:'Final browser response coverage'});
  const link=await committed(candidate,candidate.response);
  const wanted={name:file.name,sha256:file.sha256,bytes:file.bytes.length};
  await checkBytes(link);
  for(const kind of ['chrome','safari']){
    const received=await browser.receive(kind,link,{locale:kind==='chrome'?'zh':'en'});
    assert.deepEqual(received,wanted);
    save(kind+'RecipientBytes',{verified:true,systemDownload:kind==='chrome',...received});
    if(kind==='chrome')await afterFirstBrowser?.();
  }
  const revoked=await browser.revoke('chrome',link);
  const observed=await probe.share('alice',revoked.revokeKey);
  assert.deepEqual([observed.action,observed.shareId],['revoke',link.share.shareId]);
  compareInstants(observed.revokedAt,revoked.revokedAt,'Revocation time');
  save('verifiedRevocation',{originalKey:revoked.revokeKey,shareId:observed.shareId,revokedAt:revoked.revokedAt});
  for(const kind of ['chrome','safari'])await browser.revoked(kind,link);
  const after=await probe.counters();
  assert.deepEqual([after.links-before.links,after.shareEvents-before.shareEvents,after.published,after.snapshots],
    [1,2,before.published,before.snapshots]);
  const audit=await probe.historyAudit();
  const history=json(await http.owner('alice','/api/sites/history/activity'),200,'independent history entrypoint');
  assert.deepEqual(audit.map(row=>row.key).sort(),[link.input.key,revoked.revokeKey].sort());
  for(const row of audit){
    const item=history.items.find(event=>event.id==='share-event:'+row.key);
    assert.equal(item?.action,row.action+'-share');
    compareInstants(item.at,row.occurredAt,'History event time');
  }
  save('history',{events:audit.length,unchangedWebsite:true,instantsMatched:true});
  await completeResponseAudit({probe,save,bearerSecrets,responseAudit,finishBrowsers});
}

async function completeResponseAudit({probe,save,bearerSecrets,responseAudit,finishBrowsers}){
  await finishBrowsers();
  const result=await probe.leaks(bearerSecrets,responseAudit);
  save('tokenLeakAudit',result);
  const worker=result.workerResponses;
  assert.deepEqual([worker.missing,worker.duplicate,worker.uncorrelated,worker.interrupted,worker.unreadable],[0,0,0,0,0]);
  assert.equal(worker.pendingResponses,0);
  assert.ok(Object.keys(worker.gatewayErrors).every(key=>['tls:ECONNRESET:none','http:ECONNRESET:bytes:completed-http'].includes(key)),
    'Gateway protocol errors may indicate unmatched browser activity');
  for(const browser of ['chrome','safari']){
    assert.ok(worker.browserCrosscheck[browser].observed>0,'independent browser request evidence: '+browser);
    assert.equal(worker.browserCrosscheck[browser].unmatched,0,'unmatched browser observations: '+browser);
    const extras=worker.browserCrosscheck[browser].gatewayOnly;
    assert.ok(extras.every(({route})=>browser==='safari'&&route==='browser_icon'),
      'Only native Safari automatic icon requests may be absent from page resource timings');
    assert.equal(worker.browserCrosscheck[browser].observed+extras.length,worker.browsers[browser],
      'two-way browser response coverage: '+browser);
  }
  assert.equal(worker.requests,worker.responses);
  assert.equal(worker.complete,worker.responses);
  assert.equal(worker.scanned,worker.complete);
  assert.deepEqual(worker.requestsByBrowser,worker.browsers);
  assert.ok(worker.safariPdfDenials.responses>0);
  assert.equal(worker.safariPdfDenials.completeEmptyNoStore,worker.safariPdfDenials.responses);
}

async function runRemainingAcceptance({http,probe,browser,save,prepare,create,committed,checkBytes,bearerSecrets,signal,responseAudit}){
  const initial=await probe.counters();
  assert.deepEqual([initial.published,initial.snapshots,initial.links,initial.shareEvents],[0,0,0,0]);
  await probe.grant('share','alice');
  const alice=await prepare(0);
  const short=await create(alice,{minutes:1},'One-minute expiry');
  const readExpiry=()=>probe.expiry(short.share.shareId);
  const before=await readExpiry();
  assert.deepEqual([before.type,before.revoked,before.ownerOpen,before.readerOpen],
    ['timestamp with time zone',false,true,true]);
  compareInstants(before.expiresAt,short.record.expiresAt,'Persisted expiry');
  assert.equal(instantMicros(before.expiresAt),BigInt(before.expiresUs));
  assert.equal(instantMicros(before.at),BigInt(before.nowUs));
  assert.ok(instantMicros(before.at)<instantMicros(before.expiresAt),'database clock is inside validity');
  const beforeResponse=await checkBytes(short,{warm:true});
  const beforeResponseClock=await readExpiry();
  assert.ok(instantMicros(beforeResponseClock.at)<instantMicros(before.expiresAt),'first reply finished before expiry');
  save('expiryBefore',{...before,http:beforeResponse.status,bytes:beforeResponse.bytes.length,afterRead:beforeResponseClock});
  const after=await waitForTrustedEpoch({read:readExpiry,before:beforeResponseClock,signal,pause:probe.pauseForExpiry});
  const expired=await http.recipient(short.token,{warm:true});
  const finalExpiry=await readExpiry();
  save('trustedExpiry',{before,after,final:finalExpiry,httpBefore:beforeResponse.status,httpAfter:expired.status,
    bytesAfter:expired.bytes.length,privateCache:/\bprivate, no-store\b/.test(expired.headers['cache-control']??'')});
  expect(expired,410,'expired after confirmed database epoch');
  assert.equal(expired.bytes.length,0,'expiry denial returns no private bytes');
  compareInstants(finalExpiry.expiresAt,before.expiresAt,'Expiry after denial');
  assert.deepEqual([finalExpiry.revoked,finalExpiry.ownerOpen,finalExpiry.readerOpen],[false,true,true]);

  const bob=await prepare(3);
  await probe.grant('share','bob');
  await probe.grant('history','alice');
  await probe.grant('history','bob');
  const forRecipient=await browser.create('chrome',alice,{days:1,memo:'Account-independent recipient'});
  const active=await committed(forRecipient,forRecipient.response);
  const other=await create(bob,{minutes:60},'Bob history isolation');
  const forSafari=await browser.create('safari',alice,{minutes:120,memo:'Safari download and denial'});
  const safariLink=await committed(forSafari,forSafari.response);
  const auditPre=await probe.counters();
  const revoke={action:'revoke',key:randomUUID(),shareId:safariLink.share.shareId};
  const safari=await browser.receive('safari',safariLink,{locale:'en',revoke:async()=>{
    const result=receipt(await http.submit('alice',revoke),revoke);
    assert.ok(result.revokedAt);
  }});
  assert.deepEqual(safari,{name:alice.name,sha256:alice.sha256,bytes:alice.bytes.length});
  assert.ok((await probe.share('alice',revoke.key)).revokedAt);
  expect(await http.recipient(safariLink.token,{warm:true}),410,'new Safari share download request after revoke');
  const afterChanged=await probe.counters();
  assert.equal(afterChanged.shareEvents,auditPre.shareEvents+1);
  receipt(await http.submit('alice',revoke),revoke);
  expect(await http.list('bob',{'x-workspace-draft-scope':'0'.repeat(64)}),409,'wrong management workspace');
  expect(await http.submit('bob',{...revoke,key:randomUUID()}),404,'cross-tenant management');
  expect(await http.submit('alice',{...revoke,key:randomUUID(),shareId:randomUUID()}),404,'missing-record management');
  assert.equal(json(await http.receipt('alice',{key:randomUUID(),fingerprint:'8'.repeat(64)}),200,'unsubmitted original receipt').state,'unknown');
  assert.deepEqual(await probe.counters(),afterChanged,'replay and denied or unknown requests do not create effects');

  const audit=await probe.historyAudit();
  const aliceKeys=[short.input.key,active.input.key,safariLink.input.key,revoke.key];
  const bobKey=other.input.key;
  const expectedKeys=[...aliceKeys,bobKey];
  assert.deepEqual(audit.map(row=>row.key).sort(),expectedKeys.sort());
  for(const row of audit){
    const isBob=row.key===bobKey;
    assert.equal(row.site,isBob?bob.site:alice.site);
    assert.equal(row.actor,isBob?bob.owner:alice.owner);
    assert.equal(row.action,row.key===revoke.key?'revoke':'create');
    if(row.key===revoke.key)assert.equal(row.shareId,safariLink.share.shareId);
  }
  const history=async (actor,keys)=>{
    const response=await http.owner(actor,'/api/sites/history/activity');
    const rows=json(response,200,actor+' own history').items.filter(row=>['create-share','revoke-share'].includes(row.action));
    assert.deepEqual(rows.map(row=>row.id).sort(),keys.map(key=>'share-event:'+key).sort());
    for(const row of rows)assert.deepEqual(Object.keys(row).sort(),['action','at','id','section']);
    const exposed=response.bytes.toString();
    assert.ok(!exposed.includes('users-site-assets-private')&&!exposed.includes('%PDF-'));
    for(const token of bearerSecrets)assert.ok(!exposed.includes(token),'bearer absent from history');
    return rows.length;
  };
  const aliceEvents=await history('alice',aliceKeys);
  const bobEvents=await history('bob',[bobKey]);
  await browser.history();
  save('history',{aliceEvents,bobEvents,independentAudit:audit,published:afterChanged.published,snapshots:afterChanged.snapshots});
  assert.deepEqual([afterChanged.published,afterChanged.snapshots],[initial.published,initial.snapshots]);

  const switchAccount=await browser.prepareAccountSwitch(alice.name,
    {key:active.input.key,fingerprint:await shareFingerprint(active.input)},{includeSafari:true});
  const verifyAccountSwitch=async()=>{
    const switched=await switchAccount();
    const old=expect(await http.list('alice'),401,'signed-out Owner Session');
    const recipient=expect(await http.recipient(active.token,{method:'HEAD',warm:true}),200,'recipient remains authorized after Owner logout');
    save('accountSwitch',{...switched,oldOwnerStatus:old.status,recipientStatus:recipient.status});
  };
  save('security',await probe.security({http,unaffected:active,expect,verifyAccountSwitch,targeted:true}));
  assert.deepEqual(await probe.counters(),afterChanged);
  const auditResult=await probe.leaks(bearerSecrets,responseAudit);
  save('tokenLeakAudit',auditResult);
  const denial=auditResult.workerResponses.safariPdfDenials;
  assert.ok(denial.responses>0,'Expected a Safari PDF request after revocation');
  assert.equal(denial.completeEmptyNoStore,denial.responses,'Safari denial returns no PDF bytes and disables caching');
}
