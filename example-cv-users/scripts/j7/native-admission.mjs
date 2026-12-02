import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {j6aSourceInputs,j6CatalogFence,j6NativeTarget} from '../j6/native-target.mjs';
import {j7EditorSignatures} from './native-editor.mjs';
import {j5CatalogFence,j5NativeTarget,j5SourceInputs} from '../j5/native-target.mjs';

const signature='site_api.s412_ai_admission(text,jsonb)';
const roleScope=role=>`has_function_privilege(${role},'${signature}','EXECUTE')`;
const acl=(allow=[])=>`NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(
  ARRAY['anon','authenticated','authenticator','service_role']) AS roles(role)
  WHERE p.pronamespace='site_api'::regnamespace AND has_function_privilege(roles.role,p.oid,'EXECUTE')
  ${allow.length?`AND (roles.role<>'authenticated' OR p.oid NOT IN (
    ${allow.map(name=>literal(name)+'::regprocedure::oid').join(',')}))`:''})`;
const id=value=>{
  assert.ok(uuid(value),'J7_NATIVE_ADMISSION_ID');
  return literal(value)+'::uuid';
};

export function j7AdmissionWindow({run,identity},qualification,{browserText=false,recoverySource=false}={}){
  assert.match(run,recoverySource?/^j6-c-[a-f0-9]{16}$/:/^j7-[a-f0-9]{16}$/,'J7_NATIVE_RUN');
  assert.ok(!recoverySource||!browserText,'J2_C2_AI_CLOSED_TEXT');
  const inputs=recoverySource?j6aSourceInputs(run):j5SourceInputs(run);
  const {owners}=qualification;
  assert.deepEqual(owners.map(owner=>[owner.slot,owner.uid,owner.siteRequest,owner.proofId]),
    ['alice','bob'].map(slot=>[slot,inputs.accounts[slot].uid,inputs.siteKeys[slot],inputs.sourceProofIds[slot]]));
  const scope=owners.map(({siteId,uid,sid,grantId})=>'('+[siteId,uid,sid,grantId].map(id).join(',')+')').join(',');
  const common=[signature,...(browserText?j7EditorSignatures:[])];
  const fence=(recoverySource?j6CatalogFence:j5CatalogFence)({run,identity});
  const start=`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);
    SELECT pg_advisory_xact_lock(hashtextextended('s412-ai-admission-v1',0));`;
  const latch=`EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass
    AND conname='business_runtime_proof_verifier_ready_check' AND convalidated)`;
  const textLatch=`EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.resume_text_runtime'::regclass
    AND conname='resume_text_runtime_enabled_check' AND convalidated)`;
  const closed=`EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    AND EXISTS(SELECT FROM site_private.s412_ai_runtime WHERE singleton AND NOT enabled)
    AND ${latch} AND ${textLatch} AND ${acl()}
    AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)`;
  const unrelated=`NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE write_enabled OR public_read_enabled OR outbox_enabled)
    AND NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE enabled)
    AND NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE enabled)
    AND NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE owner_enabled OR reader_enabled)`;
  return {
    open:`${start}
      DO $admit$ BEGIN
        IF NOT(${closed} AND ${unrelated}) OR EXISTS(SELECT FROM site_private.s412_ai_grants)
          OR (SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL)<>2
          OR (SELECT count(*) FROM (VALUES ${scope}) o(site,uid,sid,grant_id)
            JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(o.grant_id,o.uid,o.sid)
            JOIN site_data.sites d ON (d.id,d.owner_auth_user_id)=(o.site,o.uid)
            JOIN auth.sessions s ON (s.id,s.user_id)=(o.sid,o.uid)
            WHERE g.purpose='business' AND g.revoked_at IS NULL
             AND least(s.not_after,g.expires_at,g.absolute_expires_at)>clock_timestamp()+interval '3 minutes')<>2
        THEN RAISE insufficient_privilege; END IF;
      END $admit$;
      INSERT INTO site_private.s412_ai_grants(grant_id,site_id,uid,sid,starts_at,expires_at)
        SELECT o.grant_id,o.site,o.uid,o.sid,clock.at,clock.at+interval '3 minutes'
        FROM (VALUES ${scope}) o(site,uid,sid,grant_id) CROSS JOIN (SELECT clock_timestamp() AS at) clock;
      ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_proof_verifier_ready_check;
      UPDATE site_private.business_runtime SET enabled=true,proof_verifier_ready=true WHERE singleton;
      GRANT EXECUTE ON FUNCTION ${common.join(',')} TO authenticated;
      ${browserText?`ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT resume_text_runtime_enabled_check;
      UPDATE site_private.resume_text_runtime SET enabled=true WHERE singleton;
      UPDATE site_private.text_publication_runtime SET write_enabled=true WHERE singleton;`:''}
      UPDATE site_private.s412_ai_runtime SET enabled=true WHERE singleton;
      DO $acl$ BEGIN IF NOT (${acl(common)} AND ${roleScope("'authenticated'")}) THEN RAISE insufficient_privilege; END IF; END $acl$;
      COMMIT;`,
    close:`${start}
      UPDATE site_private.s412_ai_runtime SET enabled=false WHERE singleton;
      UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false WHERE singleton;
      UPDATE site_private.s412_ai_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      REVOKE EXECUTE ON FUNCTION ${common.join(',')} FROM authenticated;
      ${browserText?`UPDATE site_private.resume_text_runtime SET enabled=false WHERE singleton;
      UPDATE site_private.text_publication_runtime SET write_enabled=false WHERE singleton;
      DO $text_latch$ BEGIN IF NOT (${textLatch}) THEN ALTER TABLE site_private.resume_text_runtime
        ADD CONSTRAINT resume_text_runtime_enabled_check CHECK(NOT enabled); END IF; END $text_latch$;`:''}
      DO $latch$ BEGIN IF NOT (${latch}) THEN ALTER TABLE site_private.business_runtime
        ADD CONSTRAINT business_runtime_proof_verifier_ready_check CHECK(NOT proof_verifier_ready); END IF; END $latch$;
      COMMIT;`,
    verify:`BEGIN READ ONLY;
      ${fence}
      SELECT (${closed} AND ${unrelated}
        AND NOT EXISTS(SELECT FROM site_private.s412_ai_grants WHERE revoked_at IS NULL));
      ROLLBACK;`,
  };
}

export function bindJ7NativeAdmission({run,qualification,take,record,signal,allowedOriginals,recoverySource=false}){
  assert.match(run,recoverySource?/^j6-c-[a-f0-9]{16}$/:/^j7-[a-f0-9]{16}$/,'J7_NATIVE_RUN');
  const {owners,ownerTokens,socketPath}=qualification;
  assert.equal(socketPath,(recoverySource?j6NativeTarget(run):j5NativeTarget(run)).restSocket,'J7_NATIVE_RPC_SOCKET');
  const socket=assertSocketIdentity(socketPath);
  return async function fetch(request){
    const token=request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
    const owner=owners[ownerTokens.indexOf(token)];
    if(!owner||request.url!=='https://users.ai-admission.example.invalid/rpc/s412_ai_admission'||
      request.method!=='POST'||request.headers.has('cookie')||
      request.headers.get('content-type')!=='application/json'){
      return Response.json({code:'42501'},{status:403});
    }
    const {action,args}=await request.json();
    assert.ok(['reserve','receipt','finish'].includes(action)&&uuid(args?.requestId),'J7_NATIVE_RPC_COMMAND');
    if(allowedOriginals&&!allowedOriginals[owner.slot]?.includes(args.requestId))
      return Response.json({code:'42501'},{status:403});
    if(args.binding?.siteId!==undefined&&args.binding.siteId!==owner.siteId)
      return Response.json({code:'42501'},{status:403});
    signal?.throwIfAborted();
    assertSocketIdentity(socketPath,socket);
    take({rpc:1,...(action==='receipt'?{keyReads:1}:{nativeWrites:1})});
    const witness={action,requestId:args.requestId,siteId:owner.siteId,uid:owner.uid,sid:owner.sid};
    record({...witness,state:'dispatching'});
    const result=await unixRpc(socketPath,'s412_ai_admission',{action,args},token,'site_api',signal);
    record({...witness,state:'observed',http:result.status,code:result.body?.code??null,result:result.body?.state??null});
    return Response.json(result.body,{status:result.status});
  };
}
