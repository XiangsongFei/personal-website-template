// Isolated mTLS PostgreSQL fixture. Auth sessions are synthetic. Signatures,
// legacy dispatcher, grants and existing text operations run in PostgreSQL.
import assert from 'node:assert/strict';
import {createHmac,randomUUID,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setupPilot} from './s5-pilot-binding.mjs';
import {jsonSQL} from '../scripts/s5/postgres-repository.mjs';
import {prepareIntroduction} from '../lib/editor/introduction-dto.ts';
import {emptyTextContent,textCommand,textCommandDigest} from '../lib/editor/resume-text.ts';

const candidate=readFileSync(new URL('../supabase/candidates/s5-managed/07-pilot-draft.sql',import.meta.url),'utf8');
const now=()=>Math.floor(Date.now()/1000);
const refused=(work,code='42501')=>assert.rejects(work,{code});

test('pilot draft entry on a closed restricted PG17 predecessor',{timeout:90000},async t=>{
  const {sql,prefix,project}=await setupPilot(t);
  const secret=randomBytes(32).toString('hex');
  const membership=()=>sql(`SELECT grantor::regrole,admin_option,inherit_option,set_option,
    pg_has_role(current_user,roleid,'SET'),pg_has_role(current_user,roleid,'USAGE')
    FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ecv_product_request'::regrole`);
  async function unchanged(){
    assert.equal(await membership(),'supabase_admin|t|f|f|f|f');
    assert.equal(await sql(`SELECT has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE'),
      has_schema_privilege('authenticated','cv_product_gate','USAGE'),
      has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE'),
      has_schema_privilege('ecv_product_request','cv_s5_gate','CREATE'),
      (SELECT enabled FROM cv_v41_files.runtime WHERE singleton),
      (SELECT enabled FROM cv_product_private.s5_runtime WHERE singleton)`),'f|f|f|f|f|f');
  }
  const fingerprint=()=>sql(`SELECT oid,proowner,proacl,encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex')
    FROM pg_proc WHERE oid IN ('public.ecv_account_text_v1(text,text)'::regprocedure,
    'cv_product_gate.dispatch(text,text)'::regprocedure,'cv_product_private.actor(boolean)'::regprocedure) ORDER BY 1`);
  const before=await fingerprint();
  await t.test('rejects wrong pins and fully rolls back a fault before commit',async()=>{
    await unchanged();
    await refused(sql(prefix+"SET ecv.s5_dispatch_sha256='"+'0'.repeat(64)+"';"+candidate));
    await refused(sql(prefix+"SET ecv.s5_actor_sha256='"+'0'.repeat(64)+"';"+candidate));
    await refused(sql(prefix+candidate.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),'22012');
    assert.equal(await sql("SELECT to_regclass('cv_s5_gate.pilot') IS NULL, to_regprocedure('public.ecv_s5_draft_v1(text,text)') IS NULL"),'t|t');
    await unchanged();
    assert.equal(await fingerprint(),before);
  });
  await sql(prefix+candidate);
  async function makeOwner(){
    const sub=randomUUID(),session_id=randomUUID();
    const siteId=await sql(`SELECT cv_product_private.s5_test_session('${sub}','${session_id}',true)`,'s5_identity');
    const iat=now();
    return {siteId,claims:{sub,session_id,iat,exp:iat+3600,iss:'https://'+project+'.supabase.co/auth/v1',
      aud:'authenticated',role:'authenticated',is_anonymous:false,amr:[{method:'password',timestamp:iat}]}};
  }
  const a=await makeOwner(),b=await makeOwner(),c=await makeOwner();
  function wire(owner,op='get_my_site',args={},patch={}){
    const {sub:uid,session_id:sid,iat}=owner.claims;
    const payload=JSON.stringify({v:1,uid,sid,project,iat,at:now(),nonce:randomUUID(),op,args,...patch});
    return {payload,proof:createHmac('sha256',secret).update(payload).digest('hex')};
  }
  async function send(owner,packet=wire(owner),claims=owner.claims,role='authenticated',method='POST'){
    assert.ok(['anon','authenticated'].includes(role)&&['GET','POST'].includes(method));
    const result=await sql(`BEGIN; SET LOCAL ROLE ${role}; SET LOCAL request.method='${method}';
      DO $$ BEGIN PERFORM set_config('request.jwt.claims',(${jsonSQL(claims)})::text,true); END $$;
      SELECT public.ecv_s5_draft_v1(d->>'payload',d->>'proof') FROM (SELECT ${jsonSQL(packet)} d) q;
      COMMIT;`,'authenticator');
    return JSON.parse(result);
  }
  const call=(who,op,args)=>send(who,wire(who,op,args));
  await t.test('installs closed, rejects repeat, extra grants, duplicate IDs and excessive windows',async()=>{
    await unchanged();
    assert.equal(await fingerprint(),before);
    assert.equal(await sql("SELECT count(*) FROM cv_s5_gate.pilot"),'0');
    await refused(sql(prefix+candidate));
    for(const role of ['anon','authenticated']){
      await refused(sql('SET ROLE '+role+'; SELECT count(*) FROM cv_s5_gate.pilot;','authenticator'));
      await refused(sql('SET ROLE '+role+"; SELECT public.ecv_account_text_v1(NULL,NULL);",'authenticator'));
    }
    await refused(send(a));
    for(const [second,minutes] of [[a,20],[b,91],[b,0]]){
      await refused(sql(`INSERT INTO cv_s5_gate.pilot VALUES(true,'${a.claims.sub}','${second.claims.sub}',
        now(),now()+interval '${minutes} minutes',true);`),'23514');
    }
    assert.equal(await sql("SELECT count(*) FROM cv_s5_gate.pilot"),'0');
  });
  // This disposable local database has no actual accounts or managed keys.
  await sql(`BEGIN;
    INSERT INTO cv_s5_gate.pilot VALUES(true,'${a.claims.sub}','${b.claims.sub}',
      now()-interval '1 minute',now()+interval '5 minutes',false);
    INSERT INTO cv_product_gate.signing_key VALUES(true,${jsonSQL(secret)}#>>'{}');
    UPDATE cv_product_private.runtime SET enabled=true WHERE singleton;
    COMMIT;`);
  await refused(send(a));
  await sql('UPDATE cv_s5_gate.pilot SET enabled=true WHERE singleton');
  await t.test('rejects stale passwords, wrong owner, invalid signature, replay and non-text operations',async()=>{
    await refused(send(c));
    await refused(send(a,wire(a),a.claims,'anon'));
    await refused(send(a,wire(a),a.claims,'authenticated','GET'));
    await refused(send(a,wire(a),{...a.claims,amr:[{method:'password',timestamp:now()-300},{method:'token_refresh',timestamp:now()}]}));
    await refused(send(a,wire(a),{...a.claims,amr:[...a.claims.amr,{method:'recovery',timestamp:now()}]}));
    await refused(send(a,wire(a),{...a.claims,exp:now()-1}));
    await refused(send(a,wire(b)));
    await refused(send(a,{...wire(a),proof:randomBytes(32).toString('hex')}));
    await refused(send(a,wire(a,'get_my_site',{},{at:now()-60})));
    const once=wire(a);
    assert.equal((await send(a,once)).site.id,a.siteId);
    await refused(send(a,once));
    for(const op of ['s5_release','s5_appearance','owner_ai_admission','owner_file_catalog','owner_private_history','unknown'])
      await refused(call(a,op,{}));
    await refused(call(b,'read_resume_text',{target:a.siteId,section_key:'profile'}));
  });
  await t.test('nine original text operations preserve receipts, current owner and storage isolation',async()=>{
    for(const who of [a,b]){
      const {siteId}=who;
      assert.deepEqual(await call(who,'prepare_private_workspace',{}),{siteId});
      assert.equal((await call(who,'get_my_site',{})).site.id,siteId);
      const text={zh:who===a?'海岸':'绿洲',en:who===a?'Coast':'Oasis'};
      const attempt=prepareIntroduction({siteId,state:'ready',revision:0,record:null},text,randomUUID());
      const input=attempt.body.command;
      const op='save_text_draft',args={target:siteId,input,canonical_request:JSON.stringify({operation:op,...input})};
      const saved=await call(who,op,args);
      assert.equal(saved.draft_revision,1);
      assert.deepEqual((await call(who,'read_introduction',{target:siteId})).entries[0].translations,text);
      assert.deepEqual((await call(who,'read_text_publication_operation',{...args,operation:op})).result,saved);
      const receipt=await call(who,'read_introduction_receipt',{target:siteId,operation_id:input.request_id,
        basis:0,request_digest:await attempt.digest});
      assert.deepEqual(receipt.draft.record.translations,text);
      const content=emptyTextContent('profile');
      content.translations.en.name=text.en;
      const cmd=textCommand({siteId,section:'profile',content,expectedRevision:0,requestId:randomUUID()});
      const result=await call(who,'save_resume_text',{input:cmd,canonical:JSON.stringify(cmd)});
      assert.equal(result.snapshot.revision,1);
      const lookup={target:siteId,section_key:'profile'};
      assert.deepEqual((await call(who,'read_resume_text',lookup)).content,content);
      assert.deepEqual(await call(who,'read_resume_text_operation',{...lookup,operation_id:cmd.requestId,
        request_digest:await textCommandDigest(cmd),basis:0}),result);
    }
    await unchanged();
    assert.equal(await fingerprint(),before);
  });
  await t.test('session revocation, expiry and explicit closure both block further access',async()=>{
    await sql(`SELECT cv_product_private.s5_test_session('${a.claims.sub}','${a.claims.session_id}',false)`,'s5_identity');
    await refused(send(a));
    await sql("UPDATE cv_s5_gate.pilot SET ends_at=clock_timestamp()-interval '1 second'");
    await refused(send(b));
    await sql("UPDATE cv_s5_gate.pilot SET enabled=false; UPDATE cv_product_private.runtime SET enabled=false");
    await refused(send(b));
    await unchanged();
  });
});
