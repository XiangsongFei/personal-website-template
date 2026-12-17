// Offline contract checks. No live database, permission grant or production secret.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {TARGET} from '../lib/config.ts';
import {ownerTextPolicies} from '../lib/site/owner-text-contract.ts';
import {renderManagedProduct} from '../scripts/s36-hosted/render-managed-product.mjs';

const target={projectRef:TARGET,serverVersionNum:170012};
const {install,stop,sha256}=renderManagedProduct(target);
const auth=install.get('authority.sql'),gate=install.get('managed.sql'),text=install.get('text.sql');
const hash=s=>createHash('sha256').update(s).digest('hex');
const old=name=>readFileSync(new URL('../supabase/candidates/admin-session/'+name+'.sql',import.meta.url),'utf8');
function ordered(s,...parts){
  let pos=0;
  for(const part of parts){
    const next=s.indexOf(part,pos);
    assert.ok(next>=pos,part);
    pos=next+part.length;
  }
}
test('managed candidate pins project, version and unchanged #208 business SQL, with stop outside install',()=>{
  for(const patch of [{projectRef:'another'},{serverVersionNum:170011}])
    assert.throws(()=>renderManagedProduct({...target,...patch}),/Unexpected admin/);
  assert.deepEqual([...install.keys()],['authority.sql','text.sql','managed.sql']);
  assert.equal(text,old('text'));
  for(const [name,sql] of [...install,['stop.sql',stop]]){
    assert.equal(hash(sql),sha256[name]);
    assert.doesNotMatch(sql,/SET enabled=true|ALTER ROLE \w+ LOGIN|DROP (TABLE|FUNCTION)|__MANAGED_ACTOR_HASH__|INSERT INTO cv_product_gate.signing_key/i);
  }
});
test('only gateway roles change inside actor, including native claims; activation, TLS and revocations retained',()=>{
  const actor=auth.split('$actor$')[1];
  assert.equal(actor,old('authority').split('$actor$')[1]
    .replace("'ecv_product_api'","'authenticator'").replaceAll("'ecv_product_request'","'authenticated'"));
  assert.ok(gate.includes(hash(actor)));
  for(const s of ["AND ssl IS TRUE","goal_c_r3_private.live_credential(u,first_seen)",
    "a.revoked_at IS NULL","a.id=s AND a.user_id=u","a.epoch=current_epoch","b.email_confirmed_at IS NOT NULL"])
    assert.ok(actor.includes(s),s);
});
test('private verifier binds the exact message, user and session before dispatching only #208 actions',()=>{
  ordered(gate,"session_user<>'authenticator'","IS DISTINCT FROM 'authenticated'","IS DISTINCT FROM 'POST'",
    'pg_advisory_xact_lock_shared(3303,5)',"extensions.hmac(convert_to(payload,'UTF8')","sha256(decode(proof,'hex'))",
    'envelope:=payload::jsonb',"claims->'sub'","claims->'session_id'","claims->'iat'",
    "issued<=observed-interval '30 seconds'",'INSERT INTO cv_product_gate.seen','IF NOT FOUND',
    "CASE envelope->>'op'",'ELSE RAISE insufficient_privilege;');
  const cases=[...gate.matchAll(/WHEN '(\w+)' THEN RETURN cv_product_api\.(\w+)\(/g)];
  const expected=['prepare_private_workspace',...ownerTextPolicies.map(p=>p.routine)].sort();
  assert.deepEqual(cases.map(m=>m[1]).sort(),expected);
  for(const [,op,fn] of cases)assert.equal(op,fn);
  assert.doesNotMatch(gate.split('$dispatch$')[1],/\bEXECUTE\b/i);
});
test('managed ACL keeps the public facade invoker-only, with neither table grants nor private API grants to normal users',()=>{
  assert.match(gate,/CREATE FUNCTION public\.ecv_account_text_v1[^;]*SECURITY INVOKER SET search_path=''/);
  assert.match(gate,/SET LOCAL ROLE ecv_product_request;\s+CREATE FUNCTION cv_product_gate.dispatch[^;]*SECURITY DEFINER SET search_path=''/);
  assert.deepEqual([...gate.matchAll(/^GRANT (.+) TO authenticated;/gm)].map(m=>m[1]).sort(),[
    'EXECUTE ON FUNCTION cv_product_gate.dispatch(text,text)',
    'EXECUTE ON FUNCTION public.ecv_account_text_v1(text,text)','USAGE ON SCHEMA cv_product_gate']);
  assert.equal(gate.match(/FORCE ROW LEVEL SECURITY/g).length,2);
  ordered(gate,'GRANT USAGE ON SCHEMA extensions',"NOT has_schema_privilege('ecv_product_request','extensions','USAGE')",
    'MANAGED_ACL_MISMATCH','COMMIT;');
});
test('managed stop uses the actual grantor, closes both routes and preserves data and shared Auth',()=>{
  ordered(stop,'pg_advisory_xact_lock(3303,5)','REVOKE EXECUTE ON FUNCTION public.ecv_account_text_v1',
    'SET LOCAL ROLE ecv_product_request','REVOKE EXECUTE ON FUNCTION cv_product_gate.dispatch','RESET ROLE',
    'REVOKE ecv_product_request FROM postgres','REVOKE USAGE ON SCHEMA cv_product_gate',
    'DELETE FROM cv_product_gate.signing_key','SET enabled=false','SET revoked_at=clock_timestamp()',
    'COMMIT;','pg_try_advisory_xact_lock(3303,5)','AS gate_closed','AS legacy_connections_zero');
  assert.doesNotMatch(stop,/pg_terminate_backend|ALTER ROLE authenticator|DELETE FROM (auth|cv_product_private)\.|TRUNCATE/i);
});

test('Introduction save and both receipt formats preserve canonical bilingual input on the managed wire',async t=>{
  const {managedTransport,managedOrigin}=await import('../lib/site/managed-product.ts');
  const {textDraftArgs}=await import('../lib/business/introduction-repository.mjs');
  const {createHmac,randomBytes,randomUUID}=await import('node:crypto');
  const target=randomUUID(),id=randomUUID(),secret=randomBytes(32).toString('hex');
  const save=textDraftArgs(target,{schema_version:1,request_id:id,expected_draft_revision:0,
    payload:{schema_version:1,entries:[{id,position:0,translations:{zh:'中英文介绍',en:'Introduction'}}]}});
  const messages=new Map([['save_text_draft',save],['read_text_publication_operation',{...save,operation:'save_text_draft'}],
    ['read_introduction_receipt',{target,operation_id:id,request_digest:hash(save.canonical_request),basis:0}]]);
  const claims={iss:managedOrigin+'/auth/v1',aud:'authenticated',role:'authenticated',sub:randomUUID(),session_id:randomUUID(),iat:123};
  const token='e30.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.abc';
  const adapter=managedTransport('sb_publishable_SYNTHETIC',secret),seen=[];
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    assert.equal(url,managedOrigin+'/rest/v1/rpc/ecv_account_text_v1');
    const {payload,proof}=JSON.parse(body);
    assert.equal(proof,createHmac('sha256',secret).update(payload).digest('hex'));
    const {op,args,iat}=JSON.parse(payload);
    assert.equal(iat,claims.iat);
    assert.deepEqual(args,messages.get(op));
    seen.push(op);
    return Response.json({state:'synthetic'});
  });
  for(const [op,args] of messages){
    const res=await adapter.fetch(managedOrigin+'/rpc/'+op,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(args)});
    assert.equal(res.status,200);
  }
  assert.deepEqual(seen,[...messages.keys()]);
});
