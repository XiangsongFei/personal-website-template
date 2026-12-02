import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {literal} from '../scripts/j1-a/sql.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';

const base = readFileSync(new URL('../supabase/candidates/j5/20261202071330_j5_closed_draft_metadata.sql',import.meta.url),'utf8');
const service = readFileSync(new URL('../supabase/candidates/j5/02-closed-appearance-service.sql',import.meta.url),'utf8');
const pairsService = readFileSync(new URL('../supabase/candidates/j5/03-closed-method-pairs-service.sql',import.meta.url),'utf8');
const toolBindingPath=process.env.J5_TEST_PG_TOOLS;
const database='ecv_s49_r02';
const candidateSettings={'ecv.j5_target':'j5-closed-local-candidate'};

test('J5 PostgreSQL appearance and pair services preserve revisions, rollback and session-scoped receipts',
  {skip:process.platform!=='darwin'||!toolBindingPath,timeout:60_000},()=>{
    const {binding}=JSON.parse(readFileSync(toolBindingPath,'utf8'));
    const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([key,entry])=>[key,entry.path])));
    const target=dbTarget('j2-b-'+randomBytes(8).toString('hex'),tools,{sql(){}});
    const [alice,bob,aliceSite,bobSite,aliceSession,replacementSession,bobSession]=Array.from({length:7},()=>randomUUID());
    const sql=(query,settings)=>target.queryDatabase(database,query,'supabase_admin',settings);
    try {
      target.start();
      target.query(`CREATE ROLE ecv_s3_owner NOLOGIN;
        CREATE ROLE ecv_s3_command_writer NOLOGIN;
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE authenticator NOLOGIN;
        CREATE ROLE service_role NOLOGIN;
        CREATE DATABASE ${database};`);
      sql(`CREATE SCHEMA site_data;
        CREATE SCHEMA site_private AUTHORIZATION ecv_s3_owner;
        CREATE SCHEMA site_api;
        CREATE SCHEMA extensions;
        CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
        CREATE TABLE site_data.sites(id uuid PRIMARY KEY, owner_auth_user_id uuid NOT NULL, UNIQUE(id,owner_auth_user_id));
        CREATE TABLE site_private.resume_text_revisions(site_id uuid NOT NULL, section text NOT NULL, revision bigint NOT NULL,
          content jsonb NOT NULL, PRIMARY KEY(site_id,section,revision));
        CREATE TABLE site_private.business_runtime(singleton boolean,enabled boolean,proof_verifier_ready boolean);
        CREATE TABLE site_private.resume_text_runtime(singleton boolean,enabled boolean);
        CREATE TABLE site_private.text_publication_runtime(singleton boolean,write_enabled boolean,public_read_enabled boolean,outbox_enabled boolean);
        INSERT INTO site_private.business_runtime VALUES (true,false,false);
        INSERT INTO site_private.resume_text_runtime VALUES (true,false);
        INSERT INTO site_private.text_publication_runtime VALUES (true,false,false,false);
        INSERT INTO site_data.sites VALUES (${literal(aliceSite)},${literal(alice)}),(${literal(bobSite)},${literal(bob)});
        GRANT USAGE ON SCHEMA site_data,site_private,site_api,extensions TO ecv_s3_command_writer;
        GRANT SELECT,UPDATE ON site_data.sites TO ecv_s3_command_writer;
        GRANT SELECT ON site_private.resume_text_runtime TO ecv_s3_command_writer;
        GRANT SELECT ON site_private.resume_text_revisions TO ecv_s3_command_writer;
        CREATE FUNCTION site_private.request_uid() RETURNS uuid LANGUAGE sql STABLE
          AS 'SELECT nullif(current_setting(''ecv.test_uid'',true),'''')::uuid';
        CREATE FUNCTION site_private.business_site_complete(target uuid) RETURNS boolean LANGUAGE sql STABLE
          AS 'SELECT EXISTS(SELECT FROM site_data.sites WHERE id=target AND owner_auth_user_id=site_private.request_uid())';
        CREATE FUNCTION site_private.business_qualified() RETURNS boolean LANGUAGE sql STABLE
          AS 'SELECT coalesce(current_setting(''ecv.test_qualified'',true)=''yes'',false)';
        CREATE FUNCTION site_private.s36_assert_authority(target uuid, uid uuid, sid uuid) RETURNS void LANGUAGE plpgsql AS $fixture$
        BEGIN
          IF NOT site_private.business_site_complete(target) OR NOT site_private.business_qualified()
            OR uid IS DISTINCT FROM site_private.request_uid() OR sid IS NULL
          THEN RAISE EXCEPTION 'DENIED' USING ERRCODE='42501'; END IF;
        END; $fixture$;
        CREATE FUNCTION site_private.resume_text_authorize(target uuid,section text) RETURNS record LANGUAGE plpgsql AS $fixture$
        DECLARE uid uuid:=site_private.request_uid(); sid uuid:=nullif(current_setting('ecv.test_sid',true),'')::uuid;
        BEGIN
          IF NOT EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND enabled)
          THEN RAISE EXCEPTION 'CLOSED' USING ERRCODE='PT503'; END IF;
          PERFORM site_private.s36_assert_authority(target,uid,sid);
          RETURN (uid,sid);
        END; $fixture$;`);
      sql(base,candidateSettings);
      assert.throws(()=>sql(service),/NATIVE_PSQL/);
      sql(service,candidateSettings);
      sql(pairsService,candidateSettings);
      assert.equal(sql("SELECT has_function_privilege('authenticated','site_api.j5_owner_appearance(uuid,text,jsonb)','execute');").trim(),'f');
      const aliceAuth={'ecv.test_uid':alice,'ecv.test_sid':aliceSession,'ecv.test_qualified':'yes'};
      const otherAuth={'ecv.test_uid':bob,'ecv.test_sid':bobSession,'ecv.test_qualified':'yes'};
      const operation=(action,command=null,site=aliceSite)=>{
        const value=command===null?'NULL':literal(JSON.stringify(command))+'::jsonb';
        return `SELECT site_api.j5_owner_appearance(${literal(site)},${literal(action)},${value});`;
      };
      const execute=(statement,auth,decision='COMMIT')=>{
        const claims=Object.entries(auth).map(([name,value])=>`SET LOCAL ${name} = ${literal(value)};`).join('');
        return sql(`BEGIN;${claims}SET LOCAL ROLE ecv_s3_command_writer;${statement}${decision};`);
      };
      const call=(op,command,auth=aliceAuth,site=aliceSite)=>JSON.parse(execute(operation(op,command,site),auth).trim());
      assert.throws(()=>call('read',null),/NATIVE_PSQL/);
      sql('UPDATE site_private.resume_text_runtime SET enabled=true;');
      assert.deepEqual(call('read',null),{siteId:aliceSite,revision:0,appearance:null});
      const command={requestId:randomUUID(),expectedRevision:0,appearance:{...defaultPreviewAppearance,palette:'indigo'}};
      assert.deepEqual(call('receipt',command),{state:'unknown'});
      const saved=call('save',command);
      assert.deepEqual(saved,{state:'saved',requestId:command.requestId,snapshot:{siteId:aliceSite,revision:1,appearance:command.appearance}});
      assert.deepEqual(call('save',command),saved);
      assert.deepEqual(call('receipt',command),saved);
      const newAuth={...aliceAuth,'ecv.test_sid':replacementSession};
      assert.deepEqual(call('read',null,newAuth),saved.snapshot);
      assert.throws(()=>call('receipt',command,newAuth),/NATIVE_PSQL/);
      assert.throws(()=>call('read',null,otherAuth),/NATIVE_PSQL/);
      assert.deepEqual(call('read',null,otherAuth,bobSite),{siteId:bobSite,revision:0,appearance:null});
      assert.throws(()=>call('save',{...command,requestId:randomUUID()}),/NATIVE_PSQL/);
      assert.throws(()=>call('receipt',{...command,appearance:defaultPreviewAppearance}),/NATIVE_PSQL/);
      assert.throws(()=>call('save',{...command,requestId:randomUUID(),expectedRevision:1},
        {...aliceAuth,'ecv.test_qualified':'no'}),/NATIVE_PSQL/);
      execute(operation('save',{...command,requestId:randomUUID(),expectedRevision:1}),aliceAuth,'ROLLBACK');
      assert.deepEqual(call('read',null),saved.snapshot);
      assert.equal(sql('SELECT count(*) FROM site_private.j5_appearance_revisions;').trim(),'1');

      const [project,firstZh,secondZh,firstEn,secondEn,pair]=Array.from({length:6},()=>randomUUID());
      const value=(zh,en)=>({entries:[{id:project,methods:{zh:zh.map(id=>({id})),en:en.map(id=>({id}))}}]});
      const writeProjects=(revision,content,site=aliceSite)=>sql(`INSERT INTO site_private.resume_text_revisions
        VALUES(${literal(site)},'projects',${revision},${literal(JSON.stringify(content))}::jsonb);`);
      const pairCall=(op,body,auth=aliceAuth,site=aliceSite)=>JSON.parse(execute(
        operation(op,body,site).replace('j5_owner_appearance','j5_owner_method_pairs'),auth).trim());
      writeProjects(1,value([firstZh,secondZh],[firstEn,secondEn]));
      assert.deepEqual(pairCall('read',null),{siteId:aliceSite,revision:0,projectRevision:1,pairs:[]});
      const links=[{id:pair,projectId:project,zhMethodId:secondZh,enMethodId:firstEn}];
      const pairsCommand={requestId:randomUUID(),expectedRevision:0,projectRevision:1,pairs:links};
      assert.deepEqual(pairCall('receipt',pairsCommand),{state:'unknown'});
      const paired=pairCall('save',pairsCommand);
      assert.deepEqual(paired.snapshot,{siteId:aliceSite,revision:1,projectRevision:1,pairs:links});
      assert.deepEqual(pairCall('save',pairsCommand),paired);
      assert.throws(()=>pairCall('receipt',pairsCommand,newAuth),/NATIVE_PSQL/);
      assert.throws(()=>pairCall('read',null,otherAuth),/NATIVE_PSQL/);
      writeProjects(2,value([secondZh,firstZh],[secondEn,firstEn]));
      assert.deepEqual(pairCall('read',null),{siteId:aliceSite,revision:1,projectRevision:2,pairs:links});
      assert.throws(()=>pairCall('save',{...pairsCommand,expectedRevision:1,requestId:randomUUID()}),/NATIVE_PSQL/);
      writeProjects(3,value([secondZh,firstZh],[secondEn]));
      assert.deepEqual(pairCall('read',null),{siteId:aliceSite,revision:1,projectRevision:3,pairs:[]});
      assert.deepEqual(pairCall('receipt',pairsCommand),paired);
      assert.throws(()=>pairCall('save',{...pairsCommand,requestId:randomUUID(),expectedRevision:1,projectRevision:3}),/NATIVE_PSQL/);
      const unpair={...pairsCommand,requestId:randomUUID(),expectedRevision:1,projectRevision:3,pairs:[]};
      assert.equal(pairCall('save',unpair).snapshot.revision,2);
      assert.equal(sql('SELECT count(*) FROM site_private.j5_method_pair_revisions;').trim(),'2');
    } finally {
      target.stop();
      target.remove();
      assert.equal(existsSync(target.root),false);
    }
  });
