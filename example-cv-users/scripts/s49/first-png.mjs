import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {request} from 'node:https';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';
import {nativeSealFingerprint} from '../../lib/assets/verifier-control.node.mjs';
import {localTlsRequestOptions} from './local-tls.mjs';

const scopeHeader='x-workspace-draft-scope';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const queryId=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};
const assetRoute=id=>{
  assert.ok(uuid(id));
  return '/api/files/'+id+'/content';
};

export function localWorkerRequest(origin,path,{method='GET',headers,body,agent}={}){
  assert.match(origin,/^https:\/\/localhost:\d+$/);
  assert.match(path,/^\/(?:dashboard\/files|api\/files(?:\/reference|\/[a-f0-9-]+\/content|\/operations\/[a-f0-9-]+)?|api\/sites\/resume-text\/(?:projects|preview|save|operation))$/);
  return new Promise((resolve,reject)=>{
    const wire=request(origin+path,{headers,method,agent,...localTlsRequestOptions(),signal:AbortSignal.timeout(6500)},
      async reply=>{
        try{
          let size=0;
          const parts=[];
          for await(const part of reply){
            size+=part.length;
            if(size>5*1024*1024){reply.destroy();throw Error('S49_WORKER_CONTENT_OUTSIDE_LIMIT');}
            parts.push(part);
          }
          assert.ok(reply.complete);
          resolve({status:reply.statusCode,headers:reply.headers,body:Buffer.concat(parts),reusedSocket:wire.reusedSocket});
        }catch(error){reject(error);}
      });
    wire.once('error',reject);
    wire.end(body);
  });
}

export async function browserFileAuth(origin,browser){
  const cookies=(await browser.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'));
  assert.ok(cookies.length&&cookies.every(cookie=>cookie.secure&&cookie.httpOnly));
  const requestCookie={cookie:cookies.map(({name,value})=>name+'='+value).join('; ')};
  const head=await localWorkerRequest(origin,'/dashboard/files',{method:'HEAD',headers:requestCookie});
  assert.equal(head.status,200);
  const scope=head.headers[scopeHeader];
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {...requestCookie,[scopeHeader]:scope};
}

export function firstPngAcceptance({origin,readOnly,budget,saveEvidence,workerUid,nativeWitness,screenshotPrefix='real'}){
  let ownerHeaders,expectedOwner,admitted;
  const observe=sql=>{
    budget.take('independentSqlObservations');
    return JSON.parse(readOnly(sql));
  };
  return {
    setOwner(owner,headers){
      assert.equal(expectedOwner,undefined);
      expectedOwner=owner;
      ownerHeaders=headers;
    },
    async beforeCreate({actor,asset,lease}){
      if(admitted)return;
      assert.ok(ownerHeaders);
      assert.deepEqual([actor.uid,actor.sid,actor.siteId,actor.grantId],
        [expectedOwner.uid,expectedOwner.sid,expectedOwner.siteId,expectedOwner.grantId]);
      assert.equal(asset.kind,'avatar');
      assert.equal(asset.sha256,digest(fixturePng));
      const row=observe(`SELECT json_build_object(
        'request',o.request_id,'site',o.site_id,'actor',o.actor_uid,'session',o.actor_sid,'grant',o.grant_id,
        'asset',f.asset_id,'version',f.object_version,'hash',f.sha256,'size',f.byte_size,
        'permit',p.id,'claim',p.claim_key,'verify',p.authorize_verify_key,'lease',l.id,'trace',l.trace_id,
        'committedCommands',(SELECT count(*) FROM site_private.s49_native_commands c
          WHERE c.permit_id=p.id AND pg_xact_status(c.effect_xid)='committed'),
        'pending',NOT EXISTS(SELECT FROM site_private.s49_ready_files WHERE (site_id,asset_id)=(f.site_id,f.asset_id)),
        'receipted',EXISTS(SELECT FROM site_private.s49_file_receipts r WHERE (r.site_id,r.request_id)=(o.site_id,o.request_id)),
        'objects',(SELECT count(*) FROM storage.objects))
        FROM site_private.s49_file_operations o
        JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(o.site_id,o.asset_id)
        JOIN site_private.s49_native_permits p ON (p.site_id,p.prepare_key)=(o.site_id,o.request_id)
        JOIN site_private.s49_native_leases l ON l.permit_id=p.id
        WHERE o.request_id=${queryId(asset.requestId)} AND l.trace_id=${queryId(lease.traceId)};`);
      assert.deepEqual(row,{request:asset.requestId,site:actor.siteId,actor:actor.uid,session:actor.sid,grant:actor.grantId,
        asset:asset.id,version:asset.objectVersion,hash:digest(fixturePng),size:fixturePng.length,
        permit:asset.permitId,claim:asset.claimKey,verify:asset.authorizeVerifyKey,lease:lease.id,trace:lease.traceId,
        committedCommands:2,pending:true,receipted:false,objects:0});
      admitted=row;
      saveEvidence('firstPngBeforeCreate',row);
      const pending=await localWorkerRequest(origin,assetRoute(asset.id),{headers:ownerHeaders});
      assert.equal(pending.status,404,'Pending bytes must be unavailable to their Owner');
      assert.match(pending.headers['cache-control'],/no-store/);
      saveEvidence('firstPngPendingHttp',{status:pending.status,noStore:true});
    },
    get original(){return admitted;},
    async openDirectory(browser){
      await browser.native.navigate('/dashboard/files');
      await browser.ready('return [...document.querySelectorAll("input[type=file]")].some(i=>!i.disabled)');
    },
    async run(browser){
      assert.ok(ownerHeaders);
      const name='验收头像 · S4.9.png';
      await browser.attach('上传头像',fixturePng,name,'image/png');
      await browser.selectFile(name,'avatar');
      const loaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96&&i.src.startsWith("blob:"))';
      await browser.ready(loaded,name);
      await browser.screenshot(screenshotPrefix+'-first-png');
      saveEvidence('firstPngChromeDisplayed',true);
      assert.ok(admitted);
      const {asset,request,permit,site}=admitted;
      const receiptResponse=await localWorkerRequest(origin,'/api/files/operations/'+request,{headers:ownerHeaders});
      assert.equal(receiptResponse.status,200);
      const receipt=JSON.parse(receiptResponse.body.toString('utf8'));
      assert.deepEqual(receipt,{assetId:asset,requestId:request,state:'ready'},'S49_PNG_UPLOAD_RECEIPT');
      saveEvidence('firstPngUploadReceipt',receipt);
      const content=await localWorkerRequest(origin,assetRoute(asset),{headers:ownerHeaders});
      assert.equal(content.status,200);
      assert.equal(content.headers['content-type'],'image/png');
      assert.match(content.headers['cache-control'],/no-store/);
      assert.deepEqual(content.body,fixturePng,'S49_PNG_OWNER_BYTES');
      const http={status:content.status,sha256:digest(content.body),size:content.body.length,noStore:true};
      saveEvidence('firstPngOwnerRead',http);
      const proof=observe(`SELECT json_build_object(
        'nativeVersion',obj.version,'verifiedVersion',ready.native_version,'contentHash',f.sha256,
        'sealProofHash',ready.verifier_sha256,
        'committedObjectXid',creation.registry_xid::text,'registryXmin',obj.xmin::text,
        'nativeCommitStatus',pg_xact_status(creation.registry_xid),'objectOwner',obj.owner_id,
        'metaSize',obj.metadata->'size','metaMime',obj.metadata->>'mimetype','receipt',r.state,
        'keys',(SELECT json_object_agg(c.action,c.request_id) FROM site_private.s49_native_commands c
          WHERE c.permit_id=creation.permit_id AND pg_xact_status(c.effect_xid)='committed'),
        'ownReference',(SELECT count(*) FROM site_private.s49_file_revisions h WHERE h.site_id=r.site_id AND h.asset_id=r.asset_id AND h.slot='avatar'),
        'otherReferences',(SELECT count(*) FROM site_private.s49_file_revisions h WHERE h.site_id<>r.site_id))
        FROM site_private.s49_ready_files ready
        JOIN site_private.s49_files f USING(site_id,asset_id,object_version)
        JOIN site_private.s49_file_receipts r ON (r.site_id,r.request_id)=(ready.site_id,ready.upload_request_id)
        JOIN site_private.s49_native_creations creation ON creation.permit_id=${queryId(permit)}
        JOIN storage.objects obj ON obj.bucket_id='users-site-assets-private'
          AND obj.name=ready.site_id::text||'/'||ready.asset_id::text||'/'||ready.object_version::text||'.png'
        WHERE (ready.site_id,ready.asset_id)=(${queryId(site)},${queryId(asset)}) AND obj.archived_at IS NULL AND NOT obj.is_delete_marker;`);
      saveEvidence('firstPngDatabaseObservation',proof);
      assert.ok(uuid(proof?.nativeVersion)&&proof.nativeVersion===proof.verifiedVersion,'S49_PNG_DATABASE_VERSION');
      assert.equal(proof.contentHash,digest(fixturePng),'S49_PNG_DATABASE_CONTENT_HASH');
      const create=nativeWitness.find(row=>row.operation==='create'&&row.requestId===admitted.trace);
      const verify=nativeWitness.find(row=>row.operation==='verify'&&row.objectKey===create?.objectKey);
      assert.ok(create&&verify,'S49_PNG_WITNESS_PAIR');
      assert.equal(create.nativeVersion,proof.nativeVersion,'S49_PNG_CREATE_VERSION');
      assert.equal(verify.nativeVersion,proof.nativeVersion,'S49_PNG_VERIFY_VERSION');
      assert.equal(create.committedXid,proof.committedObjectXid,'S49_PNG_WITNESS_XID');
      const expectedSeal=await nativeSealFingerprint({
        permitId:permit,requestId:request,size:fixturePng.length,sha256:proof.contentHash,
      },create,verify);
      assert.equal(proof.sealProofHash,expectedSeal,'S49_PNG_SEAL_PROOF_HASH');
      assert.equal(proof.objectOwner,workerUid);
      assert.equal(proof.metaSize,fixturePng.length);
      assert.equal(proof.metaMime,'image/png');
      assert.equal(proof.receipt,'ready');
      assert.equal(proof.nativeCommitStatus,'committed');
      assert.equal((BigInt(proof.committedObjectXid)%4_294_967_296n).toString(),proof.registryXmin);
      assert.deepEqual(proof.keys,{prepare:request,claim:admitted.claim,'authorize-verify':admitted.verify});
      assert.equal(proof.ownReference,1);
      assert.equal(proof.otherReferences,0);
      saveEvidence('firstPngCommitted',{...proof,http});
      await browser.native.reload();
      await browser.ready(loaded,name);
      await browser.screenshot(screenshotPrefix+'-first-png-refresh');
      saveEvidence('firstPngChromeRefresh',true);
      return {asset,request,nativeVersion:proof.nativeVersion};
    },
  };
}
