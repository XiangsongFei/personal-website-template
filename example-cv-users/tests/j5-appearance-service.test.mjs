import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries,safeEnv} from '../scripts/j1-a/inputs.mjs';
import {literal} from '../scripts/j1-a/sql.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';
import {installJ6TestFixture,verifyJ6NativeRelease} from './fixtures/j6-postgres-fixture.mjs';
import {verifyJ5BrowserMetadata} from './fixtures/j5-metadata-browser.mjs';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';

const base = readFileSync(new URL('../supabase/candidates/j5/20261202071330_j5_closed_draft_metadata.sql',import.meta.url),'utf8');
const service = readFileSync(new URL('../supabase/candidates/j5/02-closed-appearance-service.sql',import.meta.url),'utf8');
const pairsService = readFileSync(new URL('../supabase/candidates/j5/03-closed-method-pairs-service.sql',import.meta.url),'utf8');
const siteVersions = readFileSync(new URL('../supabase/candidates/j5/04-closed-site-version-capture.sql',import.meta.url),'utf8');
const restoreSql = readFileSync(new URL('../supabase/candidates/j5/05-closed-private-site-restore.sql',import.meta.url),'utf8');
const toolBindingPath=process.env.J5_TEST_PG_TOOLS;
const database='ecv_s49_r02';
const candidateSettings={'ecv.j5_target':'j5-closed-local-candidate'};

async function verifyVersionWriteWaits({target,tool,sql,site,auth,command,operation}){
  const connect=()=>spawn(tool.path,['-XqAt','-v','ON_ERROR_STOP=1','-w',
    '-h',target.socket,'-p',String(target.port),'-d',database,'-U','supabase_admin'],
    {env:{...safeEnv,PGOPTIONS:'-c statement_timeout=10000 -c lock_timeout=6000'},stdio:'pipe'});
  const writer=connect(),snapshot=connect();
  const tools=[writer,snapshot];
  const exits=tools.map(process=>once(process,'close'));
  let locked='',output='',error='';
  writer.stdout.setEncoding('utf8').on('data',data=>{locked+=data;});
  snapshot.stdout.setEncoding('utf8').on('data',data=>{output+=data;});
  snapshot.stderr.setEncoding('utf8').on('data',data=>{error+=data;});
  try{
    writer.stdin.write(`BEGIN; SELECT id FROM site_data.sites WHERE id=${literal(site)} FOR UPDATE;
      INSERT INTO site_private.resume_text_revisions VALUES(${literal(site)},'awards',1,'{"entries":[]}');
      SELECT 'held';
`);
    for(let i=0;i<80&&!locked.includes('held');i++)await wait(25);
    assert.match(locked,/held/);
    const claims=Object.entries(auth).map(([name,value])=>`SET LOCAL ${name}=${literal(value)};`).join('');
    snapshot.stdin.end(`SET application_name='ecv-j5-capture'; BEGIN;${claims}SET LOCAL ROLE ecv_s3_command_writer;
      ${operation('create',command,site).replace('j5_owner_appearance','j5_owner_site_version')} COMMIT;`);
    let waiting=false;
    for(let i=0;i<35&&!waiting;i++){
      waiting=sql(`SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='ecv-j5-capture' AND wait_event_type='Lock');`).trim()==='t';
      if(!waiting)await wait(30);
    }
    assert.ok(waiting,'J5_CAPTURE_MUST_WAIT_ON_SITE_WRITER');
    writer.stdin.end('COMMIT;');
    assert.deepEqual(await exits[0],[0,null]);
    assert.deepEqual(await exits[1],[3,null]);
    assert.match(error,/REVISION_CONFLICT/);
    assert.equal(output,'');
  }finally{
    for(const process of tools)if(process.exitCode===null&&process.signalCode===null)process.kill('SIGKILL');
    await Promise.allSettled(exits);
  }
}

test('J5 PostgreSQL metadata and named versions preserve revisions, rollback and original keys',
  {skip:process.platform!=='darwin'||!toolBindingPath,timeout:150_000},async()=>{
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
        CREATE TABLE site_data.draft_revisions(site_id uuid,site_revision bigint,section_key text,section_revision bigint,payload jsonb);
        CREATE TABLE site_data.section_state(site_id uuid,section_key text,revision bigint);
        ALTER TABLE site_data.sites ADD COLUMN draft_revision bigint DEFAULT 0;
        CREATE TABLE site_private.s410_history_runtime(read_enabled boolean);
        INSERT INTO site_private.s410_history_runtime VALUES(false);
        CREATE TABLE site_private.s49_files(site_id uuid,asset_id uuid,object_version uuid,display_name text,
          kind text,byte_size integer,sha256 text,PRIMARY KEY(site_id,asset_id));
        CREATE TABLE site_private.s49_ready_files(site_id uuid,asset_id uuid,object_version uuid,native_version uuid,
          PRIMARY KEY(site_id,asset_id));
        CREATE TABLE site_private.s49_file_revisions(site_id uuid,slot text,revision bigint,asset_id uuid);
        GRANT SELECT ON site_data.draft_revisions,site_data.section_state,
          site_private.s410_history_runtime,site_private.s49_file_revisions,
          site_private.s49_files TO ecv_s3_command_writer;
        ALTER TABLE site_private.s49_ready_files ENABLE ROW LEVEL SECURITY;
        ALTER TABLE site_private.s49_ready_files FORCE ROW LEVEL SECURITY;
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
        CREATE FUNCTION site_private.s410_site_granted(target uuid) RETURNS boolean LANGUAGE SQL VOLATILE AS $grant$
          SELECT site_private.business_site_complete(target)
            AND site_private.business_qualified()
            AND EXISTS(SELECT FROM site_private.s410_history_runtime WHERE read_enabled)
            AND current_setting('ecv.test_history',true) IS DISTINCT FROM 'no';
        $grant$;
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
      assert.throws(()=>sql(siteVersions),/NATIVE_PSQL/);
      sql(siteVersions,candidateSettings);
      sql(`
        CREATE FUNCTION site_private.s36_request_text(op text,input jsonb) RETURNS text LANGUAGE SQL
          AS 'SELECT input::text';
        CREATE FUNCTION site_api.save_text_draft(target uuid,input jsonb,canonical text)
        RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $save$
        DECLARE next_revision bigint;
        BEGIN
          SELECT draft_revision+1 INTO next_revision FROM site_data.sites WHERE id=target
            AND draft_revision=(input->>'expected_draft_revision')::bigint;
          IF NOT FOUND THEN RAISE EXCEPTION 'REVISION_CONFLICT'; END IF;
          INSERT INTO site_data.draft_revisions VALUES(target,next_revision,'introduction',next_revision,input->'payload');
          UPDATE site_data.section_state SET revision=next_revision WHERE (site_id,section_key)=(target,'introduction');
          UPDATE site_data.sites SET draft_revision=next_revision WHERE id=target;
          RETURN jsonb_build_object('draft_revision',next_revision);
        END $save$;
        CREATE FUNCTION site_api.save_resume_text(input jsonb,canonical text)
        RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $save$
        DECLARE revision_after bigint;
        BEGIN
          SELECT coalesce(max(revision),0)+1 INTO revision_after FROM site_private.resume_text_revisions
            WHERE (site_id,section)=((input->>'siteId')::uuid,input->>'section');
          IF revision_after IS DISTINCT FROM (input->>'expectedRevision')::bigint+1
          THEN RAISE EXCEPTION 'REVISION_CONFLICT'; END IF;
          IF current_setting('ecv.test_fault',true)='late' AND input->>'section'='awards'
          THEN RAISE EXCEPTION 'J5_FIXTURE_LATE_RESTORE_FAILURE'; END IF;
          INSERT INTO site_private.resume_text_revisions VALUES((input->>'siteId')::uuid,input->>'section',revision_after,input->'content');
          IF current_setting('ecv.test_fault',true)='revoke-late' AND input->>'section'='awards'
          THEN PERFORM set_config('ecv.test_history','no',true); END IF;
          RETURN jsonb_build_object('snapshot',jsonb_build_object('revision',revision_after));
        END $save$;
        CREATE FUNCTION site_api.s49_file_reference(request_id uuid,slot_arg text,desired uuid,basis bigint,fingerprint text)
        RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $save$
        DECLARE target uuid; n bigint;
        BEGIN
          SELECT id INTO STRICT target FROM site_data.sites WHERE owner_auth_user_id=site_private.request_uid();
          SELECT coalesce(max(revision),0) INTO n FROM site_private.s49_file_revisions WHERE site_id=target;
          IF basis<>n THEN RAISE EXCEPTION 'REVISION_CONFLICT'; END IF;
          INSERT INTO site_private.s49_file_revisions VALUES(target,slot_arg,n+1,desired);
          RETURN jsonb_build_object('state','ready','revision',n+1);
        END $save$;`);
      sql(restoreSql,candidateSettings);
      const compact={z:'with , spaces  and "quotes"',a:[1,{b:'中文 😀',a:true}]};
      assert.equal(sql(`SELECT site_private.j5_compact_wire(${literal(JSON.stringify(compact))}::jsonb);`).trim(),
        JSON.stringify({a:[1,{a:true,b:'中文 😀'}],z:compact.z}));
      installJ6TestFixture(sql);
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
      const versionCall=(op,body,auth=aliceAuth,site=aliceSite,decision='COMMIT')=>JSON.parse(execute(
        operation(op,body,site).replace('j5_owner_appearance','j5_owner_site_version'),auth,decision).trim());
      assert.throws(()=>versionCall('current',null),/NATIVE_PSQL/);
      sql(`UPDATE site_private.s410_history_runtime SET read_enabled=true;
        INSERT INTO site_data.draft_revisions VALUES (${literal(aliceSite)},0,'introduction',0,'{"entries":[]}');
        INSERT INTO site_data.section_state VALUES (${literal(aliceSite)},'introduction',0);`);
      const [asset,objectVersion,nativeVersion]=Array.from({length:3},()=>randomUUID());
      sql(`INSERT INTO site_private.s49_files VALUES
        (${literal(aliceSite)},${literal(asset)},${literal(objectVersion)},'synthetic.png','image',100,repeat('f',64));
        INSERT INTO site_private.s49_ready_files VALUES
        (${literal(aliceSite)},${literal(asset)},${literal(objectVersion)},${literal(nativeVersion)});
        INSERT INTO site_private.s49_file_revisions VALUES
        (${literal(aliceSite)},${literal('project:'+project)},1,${literal(asset)});`);
      const current=versionCall('current',null);
      assert.equal(Object.keys(current.basis.sections).length,9);
      assert.deepEqual(current.basis,{siteId:aliceSite,introduction:0,
        sections:{profile:0,contact:0,links:0,'site-text':0,education:0,experience:0,projects:3,skills:0,awards:0},
        appearance:1,methodPairs:2,files:1});
      assert.equal(current.material.files[0].nativeVersion,nativeVersion);
      assert.equal(current.material.files[0].objectVersion,objectVersion);
      const named={name:'中英文 Draft',expected:current.basis,requestId:randomUUID()};
      assert.deepEqual(versionCall('receipt',named),{state:'unknown'});
      const version=versionCall('create',named);
      assert.deepEqual(versionCall('receipt',named),version);
      assert.deepEqual(versionCall('create',named),version);
      assert.throws(()=>versionCall('receipt',named,newAuth),/NATIVE_PSQL/);
      assert.throws(()=>versionCall('current',null,{...aliceAuth,'ecv.test_history':'no'}),/NATIVE_PSQL/);
      assert.throws(()=>versionCall('version',{id:version.versionId},otherAuth),/NATIVE_PSQL/);
      assert.throws(()=>versionCall('create',{...named,name:'Other label'}),/NATIVE_PSQL/);
      assert.throws(()=>versionCall('create',{...named,requestId:randomUUID(),expected:{...named.expected,files:0}}),/NATIVE_PSQL/);
      const uncommitted={...named,requestId:randomUUID()};
      assert.equal(versionCall('create',uncommitted,aliceAuth,aliceSite,'ROLLBACK').state,'confirmed');
      assert.deepEqual(versionCall('receipt',uncommitted),{state:'unknown'});
      const read=versionCall('version',{id:version.versionId});
      assert.deepEqual(read.material,current.material);
      assert.equal(read.name,named.name);
      assert.equal(sql('SELECT count(*) FROM site_private.j5_site_versions;').trim(),'1');
      assert.equal(sql('SELECT count(*) FROM site_private.j5_version_files;').trim(),'1');
      const concurrent={...named,requestId:randomUUID()};
      await verifyVersionWriteWaits({target,tool:tools.psql,sql,site:aliceSite,auth:aliceAuth,command:concurrent,operation});
      assert.deepEqual(versionCall('receipt',concurrent),{state:'unknown'});
      assert.equal(versionCall('current',null).basis.sections.awards,1);
      assert.equal(versionCall('version',{id:version.versionId}).basis.sections.awards,0);
      const restoreCall=(op,body,auth=aliceAuth)=>JSON.parse(execute(
        operation(op,body,aliceSite).replace('j5_owner_appearance','j5_owner_private_restore'),auth).trim());
      sql(`UPDATE site_private.s49_file_revisions SET asset_id=NULL WHERE site_id=${literal(aliceSite)};`);
      const basis=versionCall('current',null).basis;
      const undo={requestId:randomUUID(),sourceVersionId:version.versionId,expected:basis};
      assert.throws(()=>restoreCall('receipt',undo),/NATIVE_PSQL/);
      sql('UPDATE site_private.j5_restore_runtime SET enabled=true;');
      assert.deepEqual(restoreCall('receipt',undo),{state:'unknown'});
      assert.throws(()=>restoreCall('restore',undo,{...aliceAuth,'ecv.test_fault':'late'}),/NATIVE_PSQL/);
      assert.throws(()=>restoreCall('restore',undo,{...aliceAuth,'ecv.test_fault':'revoke-late'}),/NATIVE_PSQL/);
      assert.deepEqual(versionCall('current',null).basis,basis);
      assert.deepEqual(restoreCall('receipt',undo),{state:'unknown'});
      assert.throws(()=>restoreCall('restore',{...undo,expected:{...basis,appearance:0}}),/NATIVE_PSQL/);
      assert.throws(()=>restoreCall('restore',undo,{...aliceAuth,'ecv.test_history':'no'}),/NATIVE_PSQL/);
      const restored=restoreCall('restore',undo);
      assert.equal(restored.destination,'private-draft');
      assert.equal(restored.basis.appearance,basis.appearance+1);
      assert.equal(restored.basis.methodPairs,basis.methodPairs+1);
      assert.equal(restored.basis.sections.projects,basis.sections.projects+1);
      const restoredDraft=versionCall('current',null);
      assert.deepEqual(restoredDraft.material.files,read.material.files);
      assert.deepEqual(restoredDraft.material.sections.projects,read.material.sections.projects);
      assert.deepEqual(restoreCall('receipt',undo),restored);
      assert.deepEqual(restoreCall('restore',undo),restored);
      assert.throws(()=>restoreCall('receipt',undo,newAuth),/NATIVE_PSQL/);
      assert.deepEqual(versionCall('version',{id:version.versionId}),read);
      assert.equal(sql('SELECT count(*) FROM site_private.j5_restore_receipts;').trim(),'1');
      verifyJ6NativeRelease({sql,execute,operation,version:version.versionId,siteId:aliceSite,
        alice:aliceAuth,bob:otherAuth,source:{nativeVersion,objectVersion}});
      if(process.env.J5_TEST_BROWSER_EVIDENCE&&process.env.J5_TEST_PLAYWRIGHT){
        await verifyJ5BrowserMetadata({root:target.root,evidence:process.env.J5_TEST_BROWSER_EVIDENCE,
          playwright:process.env.J5_TEST_PLAYWRIGHT,
          sql(site,uid,content){
            sql(`INSERT INTO site_data.sites VALUES(${literal(site)},${literal(uid)});`);
            writeProjects(1,content,site);
            sql(`INSERT INTO site_data.draft_revisions VALUES (${literal(site)},0,'introduction',0,'{"schema_version":1,"entries":[]}');
              INSERT INTO site_data.section_state VALUES (${literal(site)},'introduction',0);
              INSERT INTO site_data.site_publications(site_id) VALUES(${literal(site)});
              INSERT INTO site_data.site_domains VALUES(${literal(site)},'browser.sites.example.test','active',true,clock_timestamp());
              UPDATE site_private.s411_publication_runtime SET enabled=true;
              UPDATE site_private.j6_runtime SET owner_enabled=true,read_enabled=true,closes_at=clock_timestamp()+interval '3 minutes';
              UPDATE site_private.text_publication_runtime SET public_read_enabled=true;`);
          },
          publicRead(hostname){return JSON.parse(sql(`SELECT site_api.j6_current_public_release(${literal(hostname)});`).trim());},
          execute(site,action,input,uid,sid,resource){
            const settings={'ecv.test_uid':uid,'ecv.test_sid':sid,'ecv.test_qualified':'yes'};
            return JSON.parse(execute(operation(action,input,site).replace('j5_owner_appearance',resource),settings).trim());
          },
        });
      }
    } finally {
      target.stop();
      target.remove();
      assert.equal(existsSync(target.root),false);
    }
  });
