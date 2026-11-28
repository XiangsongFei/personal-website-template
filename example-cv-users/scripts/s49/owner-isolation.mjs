import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {uuid} from '../../lib/business/protocol.mjs';
import {localWorkerRequest} from './first-png.mjs';

const id=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};

export async function verifyOwnerIsolation({stage,sql,readOnly,saveEvidence}){
  const {budget,png,ownerHeaders,bobHeaders,usersWorker,qualification}=stage;
  const {origin}=usersWorker;
  const [alice,bob]=qualification.owners;
  const observe=sql=>{
    budget.take('independentSqlObservations');
    return JSON.parse(readOnly(sql));
  };
  const counts=()=>observe(`SELECT json_build_object(
    'objects',(SELECT count(*) FROM storage.objects),
    'files',(SELECT count(*) FROM site_private.s49_files),
    'operations',(SELECT count(*) FROM site_private.s49_file_operations),
    'versions',(SELECT count(*) FROM site_private.s49_file_revisions),
    'audit',(SELECT count(*) FROM site_private.s49_file_audit));`);
  const before=counts();
  const body=JSON.stringify({requestId:randomUUID(),slot:'avatar',assetId:png.asset,expectedRevision:0});
  const content='/api/files/'+png.asset+'/content';
  const fileReply=async(path,headers)=>{
    const r=await localWorkerRequest(origin,path,{headers});
    assert.match(r.headers['cache-control'],/no-store/);
    return r;
  };
  const bobCatalog=await fileReply('/api/files',bobHeaders);
  assert.equal(bobCatalog.status,200);
  const bobData=JSON.parse(bobCatalog.body.toString('utf8'));
  assert.equal(bobData.siteId,bob.siteId);
  assert.ok(!bobData.files.some(x=>x.id===png.asset));
  const crossSite=await fileReply(content,bobHeaders);
  assert.equal(crossSite.status,404);
  const anonymous=await fileReply(content);
  assert.equal(anonymous.status,401);
  const foreignReference=await localWorkerRequest(origin,'/api/files/reference',{method:'POST',
    headers:{...bobHeaders,origin,'content-type':'application/json','content-length':Buffer.byteLength(body)},body});
  assert.equal(foreignReference.status,404);
  assert.deepEqual(counts(),before);
  saveEvidence('ownerIsolation',{bobCatalog:bobCatalog.status,crossSite:crossSite.status,anonymous:anonymous.status,
    crossSiteReference:foreignReference.status,mutations:0});

  // Expire only Bob's session while his grant remains current. The operation
  // cannot be attributed to Alice's separate grant revocation.
  assert.equal(sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second'
      WHERE (user_id,id)=(${id(bob.uid)},${id(bob.sid)}) AND not_after>clock_timestamp() RETURNING true;`),'t');
  const expiration=observe(`SELECT json_build_object(
    'sessionExpired',EXISTS(SELECT FROM auth.sessions WHERE id=${id(bob.sid)} AND not_after<=clock_timestamp()),
    'grantActive',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${id(bob.grantId)}
      AND revoked_at IS NULL AND expires_at>clock_timestamp()));`);
  assert.deepEqual(expiration,{sessionExpired:true,grantActive:true});
  const expired=await fileReply('/api/files',bobHeaders);
  assert.ok([401,403].includes(expired.status));
  saveEvidence('sessionExpiration',{...expiration,status:expired.status});

  const warm=await fileReply(content,ownerHeaders);
  assert.equal(warm.status,200);
  assert.equal(sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
    WHERE id=${id(alice.grantId)} AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING true;`),'t');
  const revocation=observe(`SELECT json_build_object(
    'sessionActive',EXISTS(SELECT FROM auth.sessions WHERE id=${id(alice.sid)} AND not_after>clock_timestamp()),
    'grantRevoked',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${id(alice.grantId)} AND revoked_at IS NOT NULL));`);
  assert.deepEqual(revocation,{sessionActive:true,grantRevoked:true});
  const after=await fileReply(content,ownerHeaders);
  assert.equal(after.status,403);
  assert.deepEqual(counts(),before);
  saveEvidence('grantRevocation',{...revocation,warmStatus:warm.status,status:after.status,mutations:0});
}
