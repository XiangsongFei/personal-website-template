// J4/S49 standalone source with the J6-B media profile. Never a Hosted ref.
// The target, users and request keys all originate in one fresh qualification.
import {nativeStorageRegistryRole} from '../../../lib/assets/postgres-native-witness.node.mjs';
import {ASSET_BUCKET} from '../../../lib/business/asset-protocol.mjs';
import {issuer} from '../../j1-a/sql.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from '../../j6/native-target.mjs';
import {verifyGoTrueClaims} from '../../s49/native-qualification.mjs';
import {createJ6BSourceFiles} from '../../j4/source-files.mjs';
import {eligible,requireScope,validId} from './window.mjs';

export function nativePair({run,qualification:q,windowId,workerVersion,from,until}){
  requireScope(typeof run==='string'&&/^j6-b-[a-f0-9]{16}$/.test(run));
  const target=j6NativeTarget(run),inputs=j6aSourceInputs(run);
  const proof=q.observation;
  requireScope(validId(windowId)&&validId(workerVersion)&&Number.isSafeInteger(from)&&
    Number.isSafeInteger(until)&&until>from&&until-from<=360000&&Number.isSafeInteger(q.grantDeadline)&&
    until<=q.grantDeadline*1000&&q.socketPath===target.restSocket&&q.owners.length===2&&
    proof.gatesClosed===true&&proof.sites===2&&proof.receipts===2&&proof.liveSessions===4&&proof.rows.length===2&&
    q.worker.uid===inputs.accounts.worker.uid&&q.mediaReader.uid===inputs.accounts['media-reader'].uid);
  const sites=q.owners.map((owner,index)=>{
    const name=['alice','bob'][index];
    const row=proof.rows[index];
    requireScope(owner.slot===name&&owner.slug==='s49-acceptance-'+name&&owner.uid===inputs.accounts[name].uid&&
      owner.siteRequest===inputs.siteKeys[name]&&owner.proofId===inputs.sourceProofIds[name]&&
      ['slot','uid','sid','siteId','grantId','siteRequest','proofId'].every(k=>owner[k]===row[k])&&
      row.owner===true&&row.originalReceipt===true&&row.proofBound===true&&
      [row.siteCommit,row.registerCommit,row.grantCommit].every(v=>v==='committed'));
    return Object.freeze({siteId:owner.siteId,ownerId:owner.uid,sid:owner.sid,grantId:owner.grantId,
      slot:index+1,hostname:owner.slug+'.sites.example.test',requestId:owner.siteRequest});
  });
  const ids=[...sites.flatMap(s=>[s.siteId,s.ownerId,s.sid,s.grantId]),q.worker.uid,q.worker.sid,q.mediaReader.uid,q.mediaReader.sid];
  requireScope(ids.every(validId)&&new Set(ids).size===ids.length);
  function live(){const now=Date.now(); requireScope(from<=now&&now<until);}
  live();
  return Object.freeze({target:run,windowId,workerVersion,from,until,live,sites:Object.freeze(sites),
    select(siteId){const site=sites.find(s=>s.siteId===siteId);requireScope(site);return site;}});
}

// Bind the exact two short-lived, signed owner sessions. Recheck the live
// qualification separately before the native handler and again at dispatch.
export function nativeOwners(scope,qualification,jwk){
  const run=scope.target;
  requireScope(jwk.kid===run+'-source'&&jwk.d===undefined&&qualification.socketPath===j6NativeTarget(run).restSocket);
  const owners=scope.sites.map(({siteId,ownerId:uid,sid},i)=>{
    const token=qualification.ownerTokens[i];
    const claims=verifyGoTrueClaims(token,jwk);
    requireScope(claims.sub===uid&&claims.session_id===sid&&claims.iss===issuer&&
      claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false&&
      Number.isSafeInteger(claims.exp)&&(claims.nbf===undefined||Number.isSafeInteger(claims.nbf)&&claims.nbf*1000<=Date.now()));
    return {uid,sid,siteId,token,expires:claims.exp*1000};
  });
  return {owners,principal(request){
    scope.live();
    const who=owners.find(o=>request.headers.get('authorization')==='Bearer '+o.token);
    requireScope(who&&Date.now()<who.expires&&!request.headers.has('cookie'));
    return {uid:who.uid,session_id:who.sid,siteId:who.siteId};
  }};
}

export function nativeFiles(scope,options,readAdmission,journal){
  const {run,qualification,publicKey}=options;
  requireScope(run===scope.target&&typeof readAdmission==='function');
  const {principal}=nativeOwners(scope,qualification,publicKey);
  requireScope(typeof options.persist==='function'&&typeof journal.saveCreation==='function');
  const requestId=j6aSceneId(run,'file/upload/avatar');
  const siteId=scope.sites[0].siteId;
  let traffic,retired=false,admitted=false,created;
  const files=createJ6BSourceFiles({...options,persist(row){
    if(row.fileNativeTraffic)traffic=structuredClone(row.fileNativeTraffic);
    return options.persist(row);
  }});
  // Keep J4's separate verifier, independent witness login and write journal.
  // Public read is available only after retireForWorkspace, never via an owner.
  return Object.freeze({...files,
    open(){
      scope.live();
      return files.open({async beforeNativeCreate({actor,asset,lease,signal}){
        requireScope(admitted&&!created&&asset.requestId===requestId&&asset.kind==='avatar'&&
          asset.siteId===actor.siteId&&asset.siteId===siteId&&
          lease.uid===qualification.worker.uid&&lease.sid===qualification.worker.sid);
        await eligible(scope,actor,readAdmission,signal);
        created={id:lease.id,traceId:lease.traceId,key:lease.objectKey,size:asset.size,sha256:asset.sha256};
      }});
    },
    async retireForWorkspace(){
      await files.retireForWorkspace();
      const creates=traffic.nativeWitness.filter(row=>row.operation==='create');
      requireScope(creates.length===1);
      const [create]=creates;
      requireScope(created&&create.requestId===created.traceId&&create.leaseId===created.id&&create.objectKey===created.key);
      const verify=traffic.nativeWitness.filter(row=>row.operation==='verify'&&row.objectKey===create.objectKey);
      requireScope(verify.length===1&&verify[0].nativeVersion===create.nativeVersion&&verify[0].noCache===true&&
        create.registryRole===nativeStorageRegistryRole&&[create,verify[0]].every(row=>
          row.allowed===true&&row.uid===qualification.worker.uid&&row.sid===qualification.worker.sid&&
          row.bucket===ASSET_BUCKET&&row.sessionUser==='supabase_storage_admin'&&row.effectiveRole==='authenticated'));
      await journal.saveCreation(create,verify[0],created);
      retired=true;
    },
    openPublicRead(){
      scope.live();
      requireScope(retired);
      return files.openPublicRead();
    },
    async handle(request){
      const who=principal(request);
      const site=scope.select(who.siteId);
      // The unchanged J6-B budget has one permit and one create. Never
      // dispatch a second upload, including a retry after a lost reply.
      if(request.method==='POST'&&new URL(request.url).pathname==='/api/files/upload'){
        requireScope(!admitted&&who.siteId===siteId&&request.headers.get('x-asset-kind')==='avatar'&&
          request.headers.get('x-request-id')===requestId);
        admitted=true;
      }
      await eligible(scope,{uid:who.uid,sid:who.session_id,siteId:site.siteId,grantId:site.grantId},readAdmission,request.signal);
      return files.handle(request);
    },
  });
}
