import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {shareFingerprint,tokenDigest,createShareToken} from '../../lib/pdf-share/contract.ts';
import {closeLegacyPublicationAcl} from '../../scripts/s411-share/scope.mjs';
import {serverUtcSql,waitForServerExpiry} from '../../scripts/s411-share/clock.mjs';

const {PGlite}=await import(pathToFileURL(process.env.S411_SHARE_PGLITE).href);
const db=new PGlite();
const exec=sql=>db.exec(sql);
const query=async(sql,params)=>(await db.query(sql,params)).rows;
const sql=path=>readFileSync('supabase/candidates/'+path,'utf8');
const names=['01-closed-share.sql','02-closed-storage-read.sql','03-closed-history-events.sql'];
const owner=randomUUID(), bob=randomUUID(), ownerSid=randomUUID(), bobSid=randomUUID(), reader=randomUUID(), readerSid=randomUUID();
const site=randomUUID(), bobSite=randomUUID(), grant=randomUUID(), file=randomUUID(), pending=randomUUID(), version=randomUUID(), native=randomUUID();
const ownerBinding=(uid=owner,sid=ownerSid)=>exec(`SET SESSION AUTHORIZATION ecv_s3_internal_api_login; SET ROLE authenticated;
  SET request.jwt.claims='{"sub":"${uid}","session_id":"${sid}"}'`);
const admin=()=>exec('RESET ROLE; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION supabase_admin');
const ownerCall=async(view,input,proof)=> (await query('SELECT site_api.s411_share_owner($1,$2,$3) value',
  [view,input?JSON.stringify(input):null,proof??null]))[0].value;
const readShare=async(digest,trace=null)=>(await query('SELECT site_private.pdf_share_resolve($1,$2) value',[digest,trace]))[0].value;
const observer=async statement=>Object.values((await query(statement))[0])[0];

try{
  await exec("SET TIME ZONE 'Asia/Shanghai'");
  const statement=`SELECT to_char(clock_timestamp(),'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS mislabeled,
    extract(epoch FROM clock_timestamp())*1000 AS wall;`;
  const [{mislabeled,wall}]=await query(statement);
  assert.ok(Math.abs(Date.parse(mislabeled)-Number(wall)-8*3600_000)<100);
  const correct=await observer(serverUtcSql);
  assert.ok(Math.abs(Date.parse(correct)-Number(wall))<1000);
  const expiry=(await query("SELECT clock_timestamp()+interval '350 milliseconds' AS ends"))[0].ends;
  const end=expiry instanceof Date?expiry.toISOString():expiry;
  const boundary=await waitForServerExpiry(end,{observe:observer});
  assert.ok(Date.parse(boundary.before)<Date.parse(end)&&Date.parse(boundary.after)>=Date.parse(end));
  await exec('RESET TIME ZONE');
  await exec(`
    CREATE ROLE supabase_admin SUPERUSER;
    CREATE ROLE ecv_s3_owner;
    CREATE ROLE ecv_s3_command_writer;
    CREATE ROLE ecv_s3_internal_api_login;
    CREATE ROLE supabase_storage_admin;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    GRANT authenticated TO ecv_s3_internal_api_login,supabase_storage_admin;
    CREATE ROLE authenticator;
    CREATE ROLE service_role;
    CREATE SCHEMA site_data;
    CREATE SCHEMA site_private AUTHORIZATION ecv_s3_owner;
    CREATE SCHEMA site_api;
    CREATE SCHEMA auth;
    CREATE SCHEMA extensions;
    CREATE SCHEMA storage;
    CREATE SCHEMA s49_storage_gate;
    GRANT USAGE ON SCHEMA site_api TO authenticated;
    GRANT USAGE ON SCHEMA storage,s49_storage_gate TO authenticated;
    CREATE FUNCTION extensions.digest(bytea,text) RETURNS bytea LANGUAGE sql AS $sql$ SELECT pg_catalog.sha256($1) $sql$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz DEFAULT now(),is_anonymous boolean DEFAULT false,banned_until timestamptz);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,not_after timestamptz);
    CREATE TABLE site_private.business_runtime(singleton boolean, enabled boolean,proof_verifier_ready boolean);
    INSERT INTO site_private.business_runtime VALUES(true,false,false);
    CREATE TABLE site_private.text_publication_runtime(singleton boolean,write_enabled boolean,public_read_enabled boolean,outbox_enabled boolean);
    INSERT INTO site_private.text_publication_runtime VALUES(true,false,false,false);
    CREATE TABLE site_private.s49_asset_runtime(singleton boolean, enabled boolean);
    INSERT INTO site_private.s49_asset_runtime VALUES(true,false);
    CREATE TABLE site_private.s411_publication_runtime(singleton boolean, enabled boolean);
    INSERT INTO site_private.s411_publication_runtime VALUES(true,false);
    CREATE TABLE site_private.s410_history_runtime(singleton boolean,read_enabled boolean,joint_qualification boolean);
    INSERT INTO site_private.s410_history_runtime VALUES(true,false,false);
    CREATE TABLE site_private.business_session_grants(id uuid PRIMARY KEY, uid uuid, sid uuid, closed boolean DEFAULT false);
    CREATE TABLE site_private.s410_history_grants(site_id uuid,owner_uid uuid,owner_sid uuid,business_grant_id uuid,
      opened_at timestamptz,expires_at timestamptz,revoked_at timestamptz);
    CREATE TABLE site_private.resume_text_revisions(site_id uuid,section text,revision bigint,request_id uuid,occurred_at timestamptz);
    CREATE TABLE site_private.resume_text_receipts(site_id uuid,section text,revision bigint,request_id uuid);
    CREATE TABLE site_data.draft_revisions(site_id uuid,section_key text,section_revision bigint,created_at timestamptz,operation_id uuid);
    CREATE TABLE site_private.text_publication_audit(site_id uuid,operation_id uuid,action text);
    CREATE TABLE site_private.s49_file_revisions(site_id uuid,revision bigint,request_id uuid,slot text,asset_id uuid);
    CREATE TABLE site_private.s49_file_audit(site_id uuid,revision bigint,request_id uuid,occurred_at timestamptz);
    CREATE TABLE site_private.s49_file_operations(site_id uuid,request_id uuid,asset_id uuid,kind text);
    CREATE TABLE site_private.s49_file_receipts(site_id uuid,request_id uuid,asset_id uuid,received_at timestamptz,state text);
    CREATE FUNCTION site_private.s410_publication_events(uuid,boolean)
    RETURNS TABLE(row_id text,row_at timestamptz,row_action text,row_revision bigint,related text) LANGUAGE sql AS $q$
      SELECT NULL::text,NULL::timestamptz,NULL::text,NULL::bigint,NULL::text WHERE false $q$;
    CREATE FUNCTION site_private.s410_site_granted(uuid) RETURNS boolean LANGUAGE sql AS $q$ SELECT true $q$;
    GRANT USAGE ON SCHEMA site_private,site_data TO ecv_s3_command_writer;
    GRANT SELECT ON ALL TABLES IN SCHEMA site_private,site_data TO ecv_s3_command_writer;

    CREATE TABLE site_data.sites (id uuid PRIMARY KEY, owner_auth_user_id uuid, UNIQUE(id,owner_auth_user_id));
    CREATE TABLE site_private.s49_files(site_id uuid,asset_id uuid,object_version uuid,display_name text,kind text,byte_size integer,sha256 text,
      PRIMARY KEY(site_id,asset_id), UNIQUE(site_id,asset_id,object_version));
    CREATE TABLE site_private.s49_ready_files(site_id uuid,asset_id uuid,object_version uuid,native_version uuid,
      PRIMARY KEY(site_id,asset_id),FOREIGN KEY(site_id,asset_id,object_version) REFERENCES site_private.s49_files(site_id,asset_id,object_version));
    ALTER TABLE site_private.s49_files ENABLE ROW LEVEL SECURITY;
    ALTER TABLE site_private.s49_ready_files ENABLE ROW LEVEL SECURITY;
    CREATE TABLE storage.objects(bucket_id text, name text, version text,is_delete_marker boolean DEFAULT false);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE POLICY s49_native_read ON storage.objects FOR SELECT TO authenticated USING (false);
    CREATE FUNCTION site_private.request_uid() RETURNS uuid LANGUAGE sql STABLE AS $q$
      SELECT (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid $q$;
    GRANT EXECUTE ON FUNCTION site_private.request_uid() TO ecv_s3_command_writer;
    CREATE FUNCTION site_private.s49_live_auth_session(a uuid,b uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $q$
      SELECT EXISTS(SELECT FROM auth.sessions WHERE (user_id,id)=(a,b) AND (not_after IS NULL OR not_after>clock_timestamp())) $q$;
    CREATE FUNCTION site_private.lock_business_qualification() RETURNS TABLE(uid uuid,sid uuid) LANGUAGE sql AS $q$
      SELECT site_private.request_uid(),(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid $q$;
    CREATE FUNCTION site_private.business_site_complete(s uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $q$
      SELECT EXISTS(SELECT FROM site_data.sites WHERE (id,owner_auth_user_id)=(s,site_private.request_uid())) $q$;
    CREATE FUNCTION site_private.s410_exact_parent_grant(g uuid,u uuid,s uuid) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $q$
      SELECT EXISTS(SELECT FROM site_private.business_session_grants WHERE (id,uid,sid,closed)=(g,u,s,false)) $q$;
  `);
  const existing=sql('s410/01-owner-history-read.sql').split('CREATE FUNCTION site_api.s410_read_history')[1].split('ALTER FUNCTION site_api.s410_read_history')[0];
  await exec(`
    CREATE FUNCTION site_api.publish_site(uuid,jsonb,text) RETURNS int LANGUAGE sql AS 'SELECT 1';
    CREATE FUNCTION site_api.unpublish_site(uuid,jsonb,text) RETURNS int LANGUAGE sql AS 'SELECT 1';
    CREATE FUNCTION public.read_public_text(text,text) RETURNS int LANGUAGE sql AS 'SELECT 1';
    REVOKE ALL ON FUNCTION site_api.publish_site(uuid,jsonb,text),site_api.unpublish_site(uuid,jsonb,text),
      public.read_public_text(text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION site_api.publish_site(uuid,jsonb,text),site_api.unpublish_site(uuid,jsonb,text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.read_public_text(text,text) TO anon;
  `);
  const publicationAccess=`SELECT
    has_function_privilege('authenticated','site_api.publish_site(uuid,jsonb,text)','EXECUTE') AS publish,
    has_function_privilege('authenticated','site_api.unpublish_site(uuid,jsonb,text)','EXECUTE') AS withdraw,
    has_function_privilege('anon','public.read_public_text(text,text)','EXECUTE') AS public_read`;
  assert.deepEqual((await query(publicationAccess))[0],{publish:true,withdraw:true,public_read:true});
  await exec(closeLegacyPublicationAcl);
  assert.deepEqual((await query(publicationAccess))[0],{publish:false,withdraw:false,public_read:false});
  await exec('CREATE FUNCTION site_api.s410_read_history'+existing);
  await exec(`ALTER FUNCTION site_api.s410_read_history(text,jsonb) OWNER TO ecv_s3_command_writer;
    GRANT EXECUTE ON FUNCTION site_api.s410_read_history(text,jsonb) TO authenticated;`);
  await admin();
  await assert.rejects(exec(sql('s411-share/'+names[0])),{code:'42501'});
  await exec('ROLLBACK');
  await exec("SET ecv.pdf_share_target='s411-share-local-candidate'");
  // PGlite has no TCP/socket listeners and uses template1. Adapt only these
  // platform witnesses in memory. The original guard rejection is asserted.
  for(const name of names){
    await exec(sql('s411-share/'+name).replaceAll("'ecv_s49_r02'","'template1'")
      .replaceAll("current_setting('listen_addresses')<>''","false")
      .replaceAll("current_setting('listen_addresses')=''","true"));
  }
  await exec(`
    INSERT INTO auth.users(id) VALUES('${owner}'),('${bob}'),('${reader}');
    INSERT INTO auth.sessions(id,user_id) VALUES('${ownerSid}','${owner}'),('${bobSid}','${bob}'),('${readerSid}','${reader}');
    INSERT INTO site_data.sites VALUES('${site}','${owner}'),('${bobSite}','${bob}');
    INSERT INTO site_private.business_session_grants(id,uid,sid) VALUES('${grant}','${owner}','${ownerSid}');
    INSERT INTO site_private.s49_files VALUES('${site}','${file}','${version}','resume.pdf','pdf-zh',300,repeat('a',64)),
      ('${site}','${pending}','${version}','pending.pdf','pdf-en',300,repeat('a',64));
    INSERT INTO site_private.s49_ready_files VALUES('${site}','${file}','${version}','${native}');
    INSERT INTO site_private.pdf_share_grants VALUES('${site}','${owner}','${ownerSid}','${grant}',now(),now()+interval '20 minutes',NULL);
    INSERT INTO storage.objects(bucket_id,name,version) VALUES('users-site-assets-private','${site}/${file}/${version}.pdf','${native}');
  `);
  await ownerBinding();
  await assert.rejects(ownerCall('list'),{code:'42501'});
  await admin();
  await exec(`GRANT EXECUTE ON FUNCTION site_api.s411_share_owner(text,text,text) TO authenticated;
    GRANT USAGE ON SCHEMA site_private TO ecv_pdf_share_reader_login;
    GRANT EXECUTE ON FUNCTION site_private.pdf_share_resolve(text,uuid) TO ecv_pdf_share_reader_login;
    UPDATE site_private.pdf_share_runtime SET reader_uid='${reader}',reader_sid='${readerSid}';`);
  await ownerBinding();
  await assert.rejects(ownerCall('list'),{code:'PT503'});
  await admin();
  await exec('UPDATE site_private.pdf_share_runtime SET owner_enabled=true,reader_enabled=true,active_limit=1,total_limit=1');
  await ownerBinding();
  const list=await ownerCall('list');
  assert.deepEqual(list.assets.map(row=>row.id),[file]);
  const token=createShareToken(), digest=await tokenDigest(token);
  const command={action:'create',key:randomUUID(),assetId:file,version:native,digest,expiry:{minutes:120},memo:'synthetic'};
  const fp=await shareFingerprint(command);
  const saved=await ownerCall('submit',command,fp);
  assert.equal(saved.share.version,native);
  const closedCommand={...command,key:randomUUID(),digest:await tokenDigest(createShareToken())};
  const closedFingerprint=await shareFingerprint(closedCommand);
  assert.equal((await ownerCall('settle',{key:command.key},fp)).share.shareId,saved.share.shareId);
  assert.deepEqual(await ownerCall('settle',{key:closedCommand.key},closedFingerprint),{state:'abandoned',key:closedCommand.key});
  assert.deepEqual(await ownerCall('submit',closedCommand,closedFingerprint),{state:'abandoned',key:closedCommand.key});
  const nextKey=randomUUID();
  const nextFingerprint=await shareFingerprint({...closedCommand,key:nextKey});
  assert.deepEqual(await ownerCall('settle',{key:nextKey},nextFingerprint),{state:'abandoned',key:nextKey});
  for(const view of ['submit','receipt']){
    assert.equal((await ownerCall(view,view==='submit'?command:{key:command.key},fp)).share.shareId,saved.share.shareId);
  }
  await assert.rejects(ownerCall('submit',{...command,memo:'different'},fp),{code:'22023'});
  await ownerBinding(bob,bobSid);
  await assert.rejects(ownerCall('list'),{code:'42501'});
  await admin();
  await exec('SET SESSION AUTHORIZATION ecv_pdf_share_reader_login');
  const trace=randomUUID();
  assert.equal((await readShare(digest,trace)).nativeVersion,native);
  assert.equal(await readShare('f'.repeat(64)),null);
  await admin();
  await assert.rejects(exec(`DELETE FROM site_private.s49_ready_files WHERE asset_id='${file}'`),{code:'23503'});
  await exec(`SET SESSION AUTHORIZATION supabase_storage_admin; SET ROLE authenticated;
    SET storage.operation='storage.object.get_authenticated'; SET request.method='GET';
    SET request.jwt.claims='{"sub":"${reader}","session_id":"${readerSid}","role":"authenticated","aud":"authenticated","is_anonymous":false,"exp":9999999999}';
    SET request.headers='{"sb-request-id":"${trace}"}'`);
  assert.equal((await query('SELECT version FROM storage.objects')).length,1);
  await exec("SET request.headers='{}'");
  assert.equal((await query('SELECT version FROM storage.objects')).length,0);
  await ownerBinding();
  const revoke={action:'revoke',key:randomUUID(),shareId:saved.share.shareId};
  assert.ok((await ownerCall('submit',revoke,await shareFingerprint(revoke))).share.revokedAt);
  await admin();
  assert.equal((await query('SELECT count(*)::int count FROM site_private.pdf_share_receipts WHERE changed'))[0].count,2);
  await exec(`UPDATE site_private.s410_history_runtime SET read_enabled=true;
    INSERT INTO site_private.s410_history_grants VALUES('${site}','${owner}','${ownerSid}','${grant}',now(),now()+interval '20 minutes',NULL);`);
  await ownerBinding();
  const history=(await query(`SELECT site_api.s410_read_history('activity','{}'::jsonb) value`))[0].value;
  assert.deepEqual(history.items.map(item=>item.action),['revoke-share','create-share']);
  const searched=(await query("SELECT site_api.s410_read_history('activity',$1::jsonb) value",
    [JSON.stringify({search:'撤销简历分享'})]))[0].value;
  assert.deepEqual(searched.items.map(item=>item.action),['revoke-share']);
  assert.ok(history.items.every(item=>Object.keys(item).sort().join(',')==='action,at,id,section'));
  const versions=(await query(`SELECT site_api.s410_read_history('versions','{}'::jsonb) value`))[0].value;
  assert.deepEqual(versions.items,[]);
  await admin();
  await exec('SET SESSION AUTHORIZATION ecv_pdf_share_reader_login');
  assert.deepEqual(await readShare(digest),{state:'ended'});
  await admin();
  await exec(`UPDATE site_private.pdf_share_runtime SET total_limit=2;
    SET TIME ZONE 'Asia/Shanghai';`);
  await ownerBinding();
  const short={...command,key:randomUUID(),digest:await tokenDigest(createShareToken()),expiry:{minutes:1}};
  const shortResult=await ownerCall('submit',short,await shareFingerprint(short));
  const {createdAt,expiresAt}=shortResult.share;
  assert.equal(Date.parse(expiresAt)-Date.parse(createdAt),60_000);
  await exec('RESET ROLE; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION ecv_pdf_share_reader_login');
  assert.equal((await readShare(short.digest)).state,'ready');
  const elapsed=await waitForServerExpiry(expiresAt,{observe:observer});
  assert.ok(Date.parse(elapsed.before)<Date.parse(expiresAt)&&Date.parse(elapsed.after)>=Date.parse(expiresAt));
  assert.deepEqual(await readShare(short.digest),{state:'ended'});
  await admin();
  await exec('UPDATE site_private.pdf_share_runtime SET reader_enabled=false,owner_enabled=false');
  await exec('SET SESSION AUTHORIZATION ecv_pdf_share_reader_login');
  assert.equal(await readShare(digest),null);
  console.log('PASS embedded PostgreSQL 17: closed SQL, RLS, Owner, receipt, pinned lease, revoke, lifecycle FK, history splice and real one-minute SQL expiry in a non-UTC session');
}finally{await db.close();}
