// Run from example-cv-users. All connections stay inside one temporary
// Docker container. No URL, secret or live Supabase credentials required.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {startPostgres} from './local-postgres.mjs';
import {assembleClosedInstall,installationSources} from './assemble-closed-install.mjs';

const load=file=>import(pathToFileURL(process.cwd()+'/'+file).href);
const {prepareManagedFixture}=await load('tests/fixtures/s5-managed/install.mjs');
const {jsonSQL}=await load('scripts/s5/postgres-repository.mjs');
const {emptyTextContent}=await load('lib/editor/resume-text.ts');
const project=process.env.S5_ISOLATED_REF;
const actor={sub:randomUUID(),session_id:randomUUID(),role:'authenticated'};
const candidate=name=>readFileSync('supabase/candidates/s5-managed/'+name,'utf8');
const asOwner=stmt=>`BEGIN;
 DO $$ BEGIN PERFORM set_config('request.jwt.claims',(${jsonSQL(actor)})::text,true); END $$;
 ${stmt}; COMMIT;`;
const roles=['ecv_product_writer','ecv_product_request','ecv_s5_public_reader'];
const membership=`SELECT r.rolname, m.grantor::regrole, m.admin_option, m.inherit_option, m.set_option,
  pg_has_role(current_user,r.oid,'SET'),pg_has_role(current_user,r.oid,'USAGE')
  FROM pg_roles r JOIN pg_auth_members m ON m.roleid=r.oid WHERE m.member=current_user::regrole
   AND r.rolname IN ('ecv_product_writer','ecv_product_request','ecv_s5_public_reader') ORDER BY 1,2`;
const expected=names=>names.toSorted().map(r=>r+'|supabase_admin|t|f|f|f|f').join('\n');

async function predecessor(db,signer){
  // Preserve both original local predecessor checks. The fixture installs
  // the twelve existing text routine definitions with its writer owner.
  await prepareManagedFixture({sql:async text=>{
    if(!text.includes('SET LOCAL ROLE ecv_product_writer;'))return db.sql(text);
    await db.sql('GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;');
    // The original fixture grants as a superuser. In this test the grants
    // have to come from the existing function owner, with no role inheritance.
    const grant='GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA cv_product_api TO s5_gateway;';
    assert.equal(text.split(grant).length,2);
    try{return await db.sql(text.replace(grant,'SET LOCAL ROLE ecv_product_writer; '+grant+' RESET ROLE;'));}
    finally{await db.sql('REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;');}
  }});
  const meter=readFileSync('supabase/candidates/admin-ai/meter.sql','utf8');
  const first=meter.indexOf('CREATE TABLE cv_product_private.ai_runtime');
  const last=meter.indexOf('SET LOCAL ROLE ecv_product_request;',first);
  assert.ok(first>0&&last>first);
  // Closed local AI predecessor. Use its original admission routine and a
  // fixture-only signed "resolve" adapter. No production migration runs.
  await db.sql(`BEGIN;
     UPDATE cv_product_private.runtime SET project_ref=p,auth_issuer='https://'||p||'.supabase.co/auth/v1'
       FROM (SELECT ${jsonSQL(project)} #>>'{}' AS p) b WHERE singleton;
     ALTER TABLE cv_product_private.runtime ENABLE ROW LEVEL SECURITY;
     ALTER TABLE cv_product_private.runtime FORCE ROW LEVEL SECURITY;
     CREATE POLICY installer ON cv_product_private.runtime FOR SELECT TO postgres USING(singleton);

     INSERT INTO cv_product_private.accounts VALUES('${actor.sub}');
     INSERT INTO cv_product_private.s5_test_sessions VALUES('${actor.session_id}','${actor.sub}',true);
     ${meter.slice(first,last)}
     GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
     SET LOCAL ROLE ecv_product_request;
     INSERT INTO cv_product_gate.seen VALUES(gen_random_uuid(),clock_timestamp());
     CREATE FUNCTION cv_product_gate.dispatch(payload text,proof text) RETURNS jsonb
       LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $dispatch$
       BEGIN
         IF session_user<>'authenticator' OR current_setting('role') IS DISTINCT FROM 'authenticated'
           OR proof IS NULL OR NOT EXISTS(SELECT FROM cv_product_gate.signing_key WHERE singleton AND
             encode(extensions.hmac(convert_to(payload,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex')=proof)
         THEN RAISE insufficient_privilege; END IF;
         RETURN cv_product_api.owner_ai_admission('resolve',payload::jsonb);
       END $dispatch$;
     REVOKE ALL ON FUNCTION cv_product_gate.dispatch(text,text) FROM PUBLIC;
     GRANT EXECUTE ON FUNCTION cv_product_gate.dispatch(text,text) TO authenticated;
     RESET ROLE;
     GRANT USAGE ON SCHEMA cv_product_gate TO authenticated;
     REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
     REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
     CREATE POLICY local_signer ON cv_product_gate.signing_key FOR INSERT TO postgres WITH CHECK(singleton);
     INSERT INTO cv_product_gate.signing_key VALUES (true,${jsonSQL(signer)}#>>'{}');
     DROP POLICY local_signer ON cv_product_gate.signing_key;
     COMMIT;`);
}

test('restricted PG17 installer with immutable role provenance',async t=>{
  const signer=randomBytes(32).toString('hex');
  const db=await startPostgres({roleFixture:true});
  t.after(()=>db.close());
  const sql=db.sql;
  const deny=(request,code='42501')=>assert.rejects(request,{code});
  const release='01-managed-release.sql',gate='02-managed-gate.sql';
  for(const item of installationSources())t.diagnostic(item.name+' '+item.sha256);
  await predecessor(db,signer);
  await db.enableInstallerTLS();
  const actorHash=await sql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='cv_product_private.actor(boolean)'::regprocedure");
  const packet=assembleClosedInstall({project,actorHash});
  const witness=()=>sql(`SELECT to_regrole('ecv_s5_public_reader') IS NULL,
    to_regclass('cv_product_private.s5_runtime') IS NULL,to_regnamespace('cv_s5_gate') IS NULL,
    to_regprocedure('public.ecv_s5_text_v1(text,text)') IS NULL,to_regprocedure('public.ecv_s5_public_v1(text,text)') IS NULL`);
  const fingerprint=()=>sql(`SELECT p.oid,p.proowner,p.proacl,encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
    FROM pg_proc p WHERE p.pronamespace IN ('cv_product_api'::regnamespace,'cv_product_private'::regnamespace,'cv_product_gate'::regnamespace)
     AND left(proname,3)<>'s5_' ORDER BY 1`);
  const before=await fingerprint();
  async function ai(){
    const id=randomUUID(),body=JSON.stringify({requestId:id,fingerprint:randomBytes(32).toString('hex')});
    const proof=createHmac('sha256',signer).update(body).digest('hex');
    const result=await sql(asOwner(`SET LOCAL ROLE authenticated;
     SELECT cv_product_gate.dispatch(${jsonSQL(body)}#>>'{}',${jsonSQL(proof)}#>>'{}')`),'authenticator');
    assert.deepEqual(JSON.parse(result),{requestId:id,state:'unknown'});
  }
  async function callClosed(isOwner,valid){
    const now=Math.floor(Date.now()/1000);
    const claims=isOwner?{...actor,iat:now,exp:now+90,amr:[{method:'password',timestamp:now}],
      iss:'https://'+project+'.supabase.co/auth/v1',aud:'authenticated',is_anonymous:false}:{role:'anon'};
    const payload=JSON.stringify({v:1,project,at:now,nonce:randomUUID(),...(isOwner?
      {uid:actor.sub,sid:actor.session_id,iat:now,op:'s5_release',args:{target:site,view_key:'status',command:null}}:
      {op:'s5_public',args:{hostname:'synthetic.sites.example.test'}})});
    const proof=valid?createHmac('sha256',signer).update(payload).digest('hex'):randomBytes(32).toString('hex');
    const call=isOwner?'ecv_s5_text_v1':'ecv_s5_public_v1';
    return sql(`BEGIN;
      SET LOCAL ROLE ${claims.role};
      SET LOCAL request.method='POST';
      DO $$ BEGIN PERFORM set_config('request.jwt.claims',(${jsonSQL(claims)})::text,true); END $$;
      SELECT public.${call}(v->>'payload',v->>'proof') FROM (SELECT ${jsonSQL({payload,proof})} AS v) p;
      COMMIT;`,'authenticator');
  }
  const site=JSON.parse(await sql(asOwner('SELECT cv_product_api.prepare_private_workspace()'),'s5_gateway')).siteId;
  const save=async rev=>{
    const content=emptyTextContent('profile');
    content.translations.zh.name='姓名 '+rev;
    const cmd={siteId:site,section:'profile',requestId:randomUUID(),expectedRevision:rev,content};
    const result=await sql(asOwner(`SELECT cv_product_api.save_resume_text(${jsonSQL(cmd)},${jsonSQL(JSON.stringify(cmd))}#>>'{}')`),'s5_gateway');
    assert.equal(JSON.parse(result).snapshot.revision,rev+1);
    const read=await sql(asOwner(`SELECT cv_product_api.read_resume_text('${site}','profile')`),'s5_gateway');
    assert.equal(JSON.parse(read).content.translations.zh.name,'姓名 '+rev);
  };
  await t.test('matched restricted role, certificate, existing text and AI before installation',async()=>{
    assert.equal(await sql(`SELECT current_user,current_database(),rolsuper,rolbypassrls,rolcreaterole,ssl
     FROM pg_roles,pg_stat_ssl WHERE rolname=current_user AND pid=pg_backend_pid()`),'postgres|postgres|f|f|t|t');
    assert.equal(await sql(membership),expected(roles.slice(0,2)));
    assert.equal(await witness(),'t|t|t|t|t');
    await save(0);await ai();
  });
  await t.test('unmodified candidates reject absent SET grants and missing reader',async()=>{
    await deny(sql(candidate(release)));
    await deny(sql(candidate(gate)),'42P01');
    // Deliberately stage writer/request only. The unmodified 01 reader
    // guard must independently reject and roll back both temporary grants.
    const readerMissing=packet.slice(0,packet.indexOf('CREATE ROLE ecv_s5_public_reader'))+
      'GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;\n'+
      installationSources()[0].sql+'\nCOMMIT;';
    await deny(sql(readerMissing));
    assert.equal(await witness(),'t|t|t|t|t');
    assert.equal(await sql(membership),expected(roles.slice(0,2)));
  });
  await t.test('bad actor pin and a late failure leave no objects or grant changes',async()=>{
    await deny(sql(assembleClosedInstall({project,actorHash:'0'.repeat(64)})));
    assert.equal(await witness(),'t|t|t|t|t');
    await deny(sql(packet.replace(/COMMIT;\s*$/,"SELECT 1/0;\nCOMMIT;")),'22012');
    assert.equal(await witness(),'t|t|t|t|t');
    assert.equal(await sql(membership),expected(roles.slice(0,2)));
    assert.equal(await fingerprint(),before);
  });
  await t.test('atomic closed installation releases only self-granted SET',async()=>{
    await sql(packet);
    assert.equal(await sql(membership),expected(roles));
    assert.equal(await witness(),'f|f|f|f|f');
    assert.equal(await sql("SELECT enabled,closes_at IS NULL FROM cv_product_private.s5_runtime"),'f|t');
    assert.equal(await sql(`SELECT opened_at IS NULL,hard_deadline IS NULL,site_a IS NULL,site_b IS NULL,
      seal_a IS NULL,seal_b IS NULL FROM cv_product_private.s5_runtime`),'t|t|t|t|t|t');
    for(const column of ['seal_a','seal_b']){
      assert.equal(await sql(`SELECT has_column_privilege('ecv_s5_public_reader','cv_product_private.s5_runtime','${column}','SELECT')`),'f');
    }
    for(const role of roles)await deny(sql('SET ROLE '+role));
  });
  await t.test('no direct writes or private reader access, existing API unchanged',async()=>{
    const unauthorized=await sql(`SELECT count(*) FROM pg_class c CROSS JOIN
      unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_s5_public_reader']) u(role_name)
      WHERE c.relnamespace='cv_product_private'::regnamespace AND c.relkind='r' AND
        (has_any_column_privilege(u.role_name,c.oid,'INSERT,UPDATE') OR has_table_privilege(u.role_name,c.oid,'DELETE,TRUNCATE') OR
         (c.relname NOT IN ('s5_runtime','s5_addresses','s5_events') AND has_any_column_privilege(u.role_name,c.oid,'SELECT')))`);
    assert.equal(unauthorized,'0');
    for(const role of ['anon','authenticated'])await deny(sql("SET ROLE "+role+";SELECT * FROM cv_product_private.revisions;",'authenticator'));
    assert.equal(await fingerprint(),before);
    await save(1);await ai();
  });
  await t.test('fresh valid signatures see closed gates and invalid signatures are denied',async()=>{
    for(const isOwner of [true,false]){
      await deny(callClosed(isOwner,true),'PT503');
      await deny(callClosed(isOwner,false));
    }
  });
  await t.test('repeat rejected without altering existing installation',async()=>{
    await deny(sql(packet));
    assert.equal(await sql(membership),expected(roles));
    assert.equal(await sql("SELECT enabled,closes_at IS NULL FROM cv_product_private.s5_runtime"),'f|t');
    assert.equal(await fingerprint(),before);
  });
});
