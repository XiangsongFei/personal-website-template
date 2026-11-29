import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Agent} from 'node:https';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';
import {localWorkerRequest} from './first-png.mjs';

const id=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};

function fileObservation(stage,readOnly){
  return query=>{
    stage.budget.take('independentSqlObservations');
    return JSON.parse(readOnly(query));
  };
}

function counts(observe,alice,bob){
  return observe(`SELECT json_build_object(
    'objects',(SELECT count(*) FROM storage.objects),
    'files',(SELECT count(*) FROM site_private.s49_files),
    'operations',(SELECT count(*) FROM site_private.s49_file_operations),
    'receipts',(SELECT count(*) FROM site_private.s49_file_receipts),
    'versions',(SELECT count(*) FROM site_private.s49_file_revisions),
    'audit',(SELECT count(*) FROM site_private.s49_file_audit),
    'aliceRevision',(SELECT coalesce(max(revision),0) FROM site_private.s49_file_revisions WHERE site_id=${id(alice.siteId)}),
    'bobRevision',(SELECT coalesce(max(revision),0) FROM site_private.s49_file_revisions WHERE site_id=${id(bob.siteId)}));`);
}

function checkedContent(origin,path,{headers,agent}={}){
  return localWorkerRequest(origin,path,{headers,agent}).then(response=>{
    assert.match(response.headers['cache-control'],/no-store/);
    return response;
  });
}

function postReference(origin,headers,command){
  const body=JSON.stringify(command);
  return localWorkerRequest(origin,'/api/files/reference',{method:'POST',
    headers:{...headers,origin,'content-type':'application/json','content-length':Buffer.byteLength(body)},body});
}

export async function verifyOwnerIsolation({stage,readOnly,saveEvidence,storageOrigin}){
  const {budget,png,bobHeaders,usersWorker,qualification,rpc,ownerTokens,first}=stage;
  const {origin}=usersWorker;
  const [alice,bob]=qualification.owners;
  const observe=fileObservation(stage,readOnly);
  const before=counts(observe,alice,bob);
  const content='/api/files/'+png.asset+'/content';
  const bobCatalog=await checkedContent(origin,'/api/files',{headers:bobHeaders});
  assert.equal(bobCatalog.status,200);
  const bobData=JSON.parse(bobCatalog.body.toString('utf8'));
  assert.equal(bobData.siteId,bob.siteId);
  assert.ok(!bobData.files.some(x=>x.id===png.asset));
  const crossSite=await checkedContent(origin,content,{headers:bobHeaders});
  assert.equal(crossSite.status,404);
  const anonymous=await checkedContent(origin,content);
  assert.equal(anonymous.status,401);
  const foreignReference=await postReference(origin,bobHeaders,
    {requestId:randomUUID(),slot:'avatar',assetId:png.asset,expectedRevision:before.bobRevision});
  assert.equal(foreignReference.status,404);
  const permission=await rpc('s49_file_ready',ownerTokens[1],{asset_key:png.asset});
  assert.equal(permission.status,404);
  assert.equal(permission.value.code,'PT404');
  const permit=first.original;
  const command={permit_key:permit.permit,operation_key:permit.claim,trace_key:randomUUID()};
  const wrongPermit=await rpc('s49_claim_upload',ownerTokens[1],command);
  assert.equal(wrongPermit.status,403);
  assert.equal(wrongPermit.value.code,'42501');
  const repeatedPermit=await rpc('s49_claim_upload',ownerTokens[0],command);
  assert.equal(repeatedPermit.status,409);
  assert.equal(repeatedPermit.value.code,'PT409');
  assert.match(storageOrigin,/^http:\/\/127[.]0[.]0[.]1:\d+$/);
  const nativeUrl=new URL('/object/authenticated/users-site-assets-private/'+alice.siteId+'/'+png.asset+'/'+permit.version+'.png',storageOrigin);
  nativeUrl.searchParams.set('versionId',png.nativeVersion);
  async function rejectedNativeRead(target,trace,label){
    budget.http('storage',label,'storageOwnerReadsAndVerifierReads');
    const response=await fetch(target,{headers:{authorization:'Bearer '+ownerTokens[0],'sb-request-id':trace},
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
    const body=await response.json();
    assert.ok([400,404].includes(response.status),'S49_UNAUTHORIZED_NATIVE_READ');
    assert.equal(body.code,'NoSuchKey');
    return {status:response.status,code:body.code};
  }
  const unleased=await rejectedNativeRead(nativeUrl,randomUUID(),'denied_unleased_read');
  const wrongVersion=new URL(nativeUrl);
  wrongVersion.searchParams.set('versionId',randomUUID());
  const wrongPath=new URL(nativeUrl);
  wrongPath.pathname=wrongPath.pathname.replace('/'+permit.version+'.png','/'+randomUUID()+'.png');
  const boundDenials={};
  for(const [label,foreign] of [['denied_wrong_version',wrongVersion],['denied_wrong_path',wrongPath]]){
    const trace=randomUUID();
    const lease=await rpc('s49_file_read_lease',ownerTokens[0],{asset_key:png.asset,trace_key:trace});
    assert.equal(lease.status,200);
    assert.equal(lease.value.traceId,trace);
    assert.equal(lease.value.nativeVersion,png.nativeVersion);
    assert.equal(lease.value.objectKey,nativeUrl.pathname.split('/').slice(-3).join('/'));
    boundDenials[label]=await rejectedNativeRead(foreign,trace,label);
  }
  assert.deepEqual(counts(observe,alice,bob),before);
  saveEvidence('directNativeDenials',{crossSite:permission.status,crossSiteCode:permission.value.code,
    wrongPermit:wrongPermit.value.code,repeatedPermit:repeatedPermit.value.code,unleased,boundDenials});
  saveEvidence('ownerIsolation',{bobCatalog:bobCatalog.status,crossSite:crossSite.status,anonymous:anonymous.status,
    crossSiteReference:foreignReference.status,mutations:0});
}

export async function verifyOwnerQualification({stage,sql,readOnly,saveEvidence}){
  const {png,ownerHeaders,bobHeaders,usersWorker,qualification,rpc,ownerTokens}=stage;
  const {origin}=usersWorker;
  const [alice,bob]=qualification.owners;
  const observe=fileObservation(stage,readOnly);
  const before=counts(observe,alice,bob);
  const content='/api/files/'+png.asset+'/content';

  async function deniedWrites({headers,token,desired,basis,allowed}){
    const workerKey=randomUUID(), rpcKey=randomUUID();
    const command={requestId:workerKey,slot:'avatar',assetId:desired,expectedRevision:basis};
    const worker=await postReference(origin,headers,command);
    assert.ok(allowed.includes(worker.status),'S49_DISALLOWED_REFERENCE_REACHED_WORKER');
    assert.match(worker.headers['cache-control'],/no-store/);
    const rpcCommand={operation_key:rpcKey,slot_arg:command.slot,desired,basis,
      fingerprint_arg:createHash('sha256').update(JSON.stringify({...command,requestId:rpcKey})).digest('hex')};
    const direct=await rpc('s49_file_reference',token,rpcCommand);
    assert.equal(direct.status,403,'S49_DISALLOWED_REFERENCE_REACHED_RPC');
    assert.equal(direct.value.code,'42501');
    return {workerKey,workerStatus:worker.status,rpcKey,rpcStatus:direct.status,rpcCode:direct.value.code};
  }

  // Only Bob's session expires here. His grant stays live.
  assert.equal(sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second'
      WHERE (user_id,id)=(${id(bob.uid)},${id(bob.sid)}) AND not_after>clock_timestamp() RETURNING true;`),'t');
  const expiration=observe(`SELECT json_build_object(
    'sessionExpired',EXISTS(SELECT FROM auth.sessions WHERE id=${id(bob.sid)} AND not_after<=clock_timestamp()),
    'grantActive',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${id(bob.grantId)}
      AND revoked_at IS NULL AND expires_at>clock_timestamp()));`);
  assert.deepEqual(expiration,{sessionExpired:true,grantActive:true});
  const expired=await checkedContent(origin,'/api/files',{headers:bobHeaders});
  assert.ok([401,403].includes(expired.status));
  const expiredNative=await rpc('s49_file_authority',ownerTokens[1],{});
  assert.equal(expiredNative.status,403);
  assert.equal(expiredNative.value.code,'42501');
  const expiredWrites=await deniedWrites({headers:bobHeaders,token:ownerTokens[1],desired:null,
    basis:before.bobRevision,allowed:[401,403]});
  saveEvidence('sessionExpiration',{...expiration,status:expired.status,native:expiredNative.status,
    nativeCode:expiredNative.value.code,writes:expiredWrites});

  // Isolate a single TLS connection so reusedSocket proves that the
  // post-revocation request reached the same connection as the warm read.
  const agent=new Agent({keepAlive:true,maxSockets:1,maxFreeSockets:1});
  try{
    const warm=await checkedContent(origin,content,{headers:ownerHeaders,agent});
    assert.equal(warm.status,200);
    assert.equal(warm.reusedSocket,false);
    assert.equal(sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
      WHERE id=${id(alice.grantId)} AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING true;`),'t');
    const revocation=observe(`SELECT json_build_object(
      'sessionActive',EXISTS(SELECT FROM auth.sessions WHERE id=${id(alice.sid)} AND not_after>clock_timestamp()),
      'grantRevoked',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${id(alice.grantId)} AND revoked_at IS NOT NULL));`);
    assert.deepEqual(revocation,{sessionActive:true,grantRevoked:true});
    const after=await checkedContent(origin,content,{headers:ownerHeaders,agent});
    assert.equal(after.status,403);
    assert.equal(after.reusedSocket,true,'S49_WARM_CONNECTION_WAS_NOT_REUSED');
    const revokedNative=await rpc('s49_file_authority',ownerTokens[0],{});
    assert.equal(revokedNative.status,403);
    assert.equal(revokedNative.value.code,'42501');
    const revokedWrites=await deniedWrites({headers:ownerHeaders,token:ownerTokens[0],desired:png.asset,
      basis:before.aliceRevision,allowed:[403]});
    assert.deepEqual(counts(observe,alice,bob),before);
    saveEvidence('grantRevocation',{...revocation,warmStatus:warm.status,status:after.status,connectionReused:true,
      native:revokedNative.status,nativeCode:revokedNative.value.code,writes:revokedWrites,mutations:0});
  }finally{
    agent.destroy();
  }
}


export async function verifyOverwriteDenied({stage,readOnly,saveEvidence,storageOrigin}){
  assert.match(storageOrigin,/^http:\/\/127[.]0[.]0[.]1:\d+$/);
  const {first,budget,png,workerToken}=stage;
  const {site,asset,version}=first.original;
  for(const value of [site,asset,version])assert.ok(uuid(value));
  const key=[site,asset,version].join('/')+'.png';
  const observe=fileObservation(stage,readOnly);
  const registry=()=>observe(`SELECT json_agg(json_build_object('version',version,'owner',owner_id,'xmin',xmin::text)
    ORDER BY version) FROM storage.objects WHERE bucket_id='users-site-assets-private' AND name='${key}';`);
  const before=registry();
  assert.equal(before.length,1);
  assert.equal(before[0].version,png.nativeVersion);
  const trace=randomUUID();
  budget.http('storage','denied_native_overwrite','storageCreates');
  const response=await fetch(storageOrigin+'/object/users-site-assets-private/'+key,{
    method:'POST',body:fixturePng,headers:{authorization:'Bearer '+workerToken,
      'content-type':'image/png','x-upsert':'true','sb-request-id':trace},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
  });
  const value=await response.json();
  const code=typeof value.code==='string'&&/^[A-Za-z0-9_]{1,40}$/.test(value.code)?value.code:null;
  const after=registry();
  saveEvidence('overwrite',{trace,status:response.status,code,before,after});
  assert.ok([400,403,409].includes(response.status),'S49_NATIVE_OVERWRITE_NOT_DENIED');
  assert.ok(['AccessDenied','ResourceAlreadyExists','KeyAlreadyExists'].includes(code),'S49_NATIVE_OVERWRITE_ERROR');
  assert.deepEqual(after,before,'S49_NATIVE_OVERWRITE_REGISTRY_CHANGED');
}
