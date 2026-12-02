import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {nativeBinaries,sha256} from '../scripts/j1-a/inputs.mjs';
import {literal} from '../scripts/j1-a/sql.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';
import {backupShape,recoveryTools,stageVerifiedBackup} from '../scripts/j2/native-recovery.mjs';

const candidate=new URL('../supabase/candidates/j5/20261202071330_j5_closed_draft_metadata.sql',import.meta.url);
const migration=readFileSync(candidate,'utf8');
const tables=['j5_appearance_revisions','j5_method_pair_ids','j5_method_pair_revisions'];
const roles=['ecv_s3_owner','ecv_s3_command_writer','anon','authenticated','authenticator','service_role'];
const roleSql=roles.map(role=>'CREATE ROLE '+role+' NOLOGIN;').join('\n');
const db='ecv_s49_r02';
const settings={'ecv.j5_target':'j5-closed-local-candidate'};
const config=process.env.J5_TEST_PG_TOOLS;

test('J5 draft metadata candidate remains outside both frozen install plans with private ownership and no grants',()=>{
  for(const path of ['../scripts/j2/install-plan.mjs','../scripts/j4/file-backup.mjs']){
    assert.doesNotMatch(readFileSync(new URL(path,import.meta.url),'utf8'),/j5_closed_draft_metadata|j5_appearance_revisions/);
  }
  for(const name of tables)assert.match(migration,new RegExp('ALTER TABLE site_private\\.'+name+' FORCE ROW LEVEL SECURITY;'));
  assert.doesNotMatch(migration,/CREATE POLICY|SECURITY DEFINER|\bGRANT\s|site_api\./i);
});

const json=value=>literal(JSON.stringify(value))+'::jsonb';
const values=items=>items.map(literal).join(',');
const parse=value=>JSON.parse(value.trim());
const readback=`SELECT json_build_object(
  'appearance',(SELECT coalesce(json_agg(to_jsonb(v) ORDER BY site_id,revision),'[]') FROM site_private.j5_appearance_revisions v),
  'pairs',(SELECT coalesce(json_agg(to_jsonb(v) ORDER BY site_id,revision),'[]') FROM site_private.j5_method_pair_revisions v),
  'ids',(SELECT coalesce(json_agg(to_jsonb(v) ORDER BY pair_id),'[]') FROM site_private.j5_method_pair_ids v),
  'source',(SELECT coalesce(json_agg(to_jsonb(v) ORDER BY site_id,revision),'[]') FROM site_private.resume_text_revisions v),
  'rls',(SELECT json_agg(json_build_array(c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner)) ORDER BY c.relname)
    FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
    WHERE n.nspname='site_private' AND c.relname IN (${values(tables)}))); `;

function expectState(sql,statement,state){
  sql(`DO $check$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN SQLSTATE '${state}' THEN RETURN; END;
    RAISE EXCEPTION 'expected SQLSTATE ${state}';
  END $check$;`);
}

function verifyClosed(sql){
  for(const role of roles.filter(role=>role!=='ecv_s3_owner')){
    for(const table of tables){
      assert.equal(sql(`SELECT has_table_privilege('${role}','site_private.${table}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');`).trim(),'f');
    }
    assert.equal(sql(`SELECT has_function_privilege('${role}','site_private.j5_verify_method_pairs()','EXECUTE');`).trim(),'f');
  }
  for(const table of tables){
    assert.equal(sql(`SET ROLE ecv_s3_owner; SELECT count(*) FROM site_private.${table}; RESET ROLE;`).trim(),'0');
  }
  assert.equal(sql("SELECT count(*) FROM pg_policies WHERE schemaname='site_private' AND tablename IN ("+values(tables)+');').trim(),'0');
}

test('J5 PostgreSQL verifies forward install, exact pair linkage, rollback and closed point-in-time recovery',
  {skip:process.platform!=='darwin'||!config,timeout:90_000},()=>{
    const toolBinding=JSON.parse(readFileSync(config,'utf8'));
    const toolPaths=Object.fromEntries(Object.entries(toolBinding.binding.tools).map(([kind,entry])=>[kind,entry.path]));
    const native=nativeBinaries(toolPaths),tools={...native,...recoveryTools(native.psql)};
    const suffix=randomBytes(8).toString('hex');
    const source=dbTarget('j2-b-'+suffix,tools,{sql(){}});
    let restore;
    const [site,bobSite,owner,bob,sid,project,bobProject,zh,zhOther,en,enOther,pair,bobPair]=
      Array.from({length:13},()=>randomUUID());
    const digest=sha256('synthetic appearance or method-pair command');
    const projectRow=(id,zhMethods,enMethods)=>({id,methods:{zh:zhMethods.map(id=>({id})),en:enMethods.map(id=>({id}))}});
    const record={id:pair,projectId:project,zhMethodId:zh,enMethodId:en};
    try{
      const sourcePin=source.start();
      source.query(roleSql+'CREATE DATABASE '+db+';');
      const sql=(statement,options={})=>source.queryDatabase(db,statement,'supabase_admin',options);
      sql(`
        CREATE SCHEMA site_data;
        CREATE SCHEMA site_private AUTHORIZATION ecv_s3_owner;
        CREATE TABLE site_data.sites(id uuid PRIMARY KEY, owner_auth_user_id uuid NOT NULL, UNIQUE(id,owner_auth_user_id));
        CREATE TABLE site_private.resume_text_revisions(site_id uuid NOT NULL REFERENCES site_data.sites(id),
          section text NOT NULL,revision bigint NOT NULL,content jsonb NOT NULL, PRIMARY KEY(site_id,section,revision));
        CREATE TABLE site_private.business_runtime(singleton boolean,enabled boolean,proof_verifier_ready boolean);
        CREATE TABLE site_private.resume_text_runtime(singleton boolean,enabled boolean);
        CREATE TABLE site_private.text_publication_runtime(singleton boolean,write_enabled boolean,public_read_enabled boolean,outbox_enabled boolean);
        INSERT INTO site_private.business_runtime VALUES (true,false,false);
        INSERT INTO site_private.resume_text_runtime VALUES (true,false);
        INSERT INTO site_private.text_publication_runtime VALUES (true,false,false,false);
        INSERT INTO site_data.sites VALUES (${values([site,owner])}),(${values([bobSite,bob])});
        INSERT INTO site_private.resume_text_revisions VALUES
          (${literal(site)},'projects',1,${json({entries:[projectRow(project,[zh,zhOther],[en,enOther])]})}),
          (${literal(bobSite)},'projects',1,${json({entries:[projectRow(bobProject,[],[])]})});
      `);
      const legacy=sql('SELECT json_agg(content ORDER BY site_id,revision) FROM site_private.resume_text_revisions;');
      assert.throws(()=>sql(migration),/NATIVE_PSQL/);
      sql('UPDATE site_private.resume_text_runtime SET enabled=true;');
      assert.throws(()=>sql(migration,settings),/NATIVE_PSQL/);
      assert.equal(sql("SELECT to_regclass('site_private.j5_appearance_revisions') IS NULL;").trim(),'t');
      sql('UPDATE site_private.resume_text_runtime SET enabled=false;');
      sql('CREATE ROLE j5_test_unexpected NOLOGIN; ALTER DEFAULT PRIVILEGES GRANT TRUNCATE ON TABLES TO j5_test_unexpected;');
      assert.throws(()=>sql(migration,settings),/NATIVE_PSQL/);
      assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='site_private' AND tablename LIKE 'j5_%';").trim(),'0');
      sql('ALTER DEFAULT PRIVILEGES REVOKE TRUNCATE ON TABLES FROM j5_test_unexpected; DROP ROLE j5_test_unexpected;');
      sql(migration.replace(/COMMIT;\s*$/,'ROLLBACK;'),settings);
      assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='site_private' AND tablename LIKE 'j5_%';").trim(),'0');
      assert.equal(sql("SELECT to_regprocedure('site_private.j5_verify_method_pairs()') IS NULL;").trim(),'t');
      sql(migration,settings);
      assert.equal(sql('SELECT json_agg(content ORDER BY site_id,revision) FROM site_private.resume_text_revisions;'),legacy);
      assert.deepEqual(parse(sql(readback)).appearance,[]);
      assert.deepEqual(parse(sql(readback)).pairs,[]);

      const appearance=(revision,{palette='evergreen',accent='#235540',hidden="ARRAY['experience','projects']",
        person=owner,key=randomUUID()}={})=>`INSERT INTO site_private.j5_appearance_revisions
        (site_id,revision,request_id,actor_uid,actor_sid,request_digest,palette,font,layout,background,accent,
          chinese_font,english_font,heading_font,hidden_sections)
        VALUES (${literal(site)},${revision},${values([key,person,sid,digest,palette,'custom','compact',
          '#ffffff',accent,'song','georgia','serif'])},${hidden})`;
      const pairRevision=(revision,projectRevision,pairs,{target=site,person=owner}={})=>
        `INSERT INTO site_private.j5_method_pair_revisions
        (site_id,revision,project_revision,request_id,actor_uid,actor_sid,request_digest,pairs)
        VALUES (${literal(target)},${revision},${projectRevision},${values([randomUUID(),person,sid,digest])},${json(pairs)})`;
      expectState(sql,appearance(2),'23503');
      expectState(sql,appearance(1,{person:bob}),'23503');
      expectState(sql,appearance(1,{palette:'unsafe-css'}),'23514');
      expectState(sql,appearance(1,{accent:'#abcd'}),'23514');
      expectState(sql,appearance(1,{hidden:"ARRAY['projects','projects']"}),'23514');
      sql(appearance(1)+';');
      sql('BEGIN; '+appearance(2,{palette:'indigo'})+'; ROLLBACK;');
      assert.equal(parse(sql(readback)).appearance.length,1);
      sql(appearance(2,{palette:'white'})+';');
      assert.deepEqual(parse(sql(readback)).appearance.map(row=>row.palette),['evergreen','white']);
      expectState(sql,pairRevision(1,1,[record]),'23514');
      sql(`INSERT INTO site_private.j5_method_pair_ids VALUES (${values([pair,site,project])}),(${values([bobPair,bobSite,bobProject])});`);
      expectState(sql,pairRevision(1,1,[record,record]),'23514');
      expectState(sql,pairRevision(1,1,[{...record,zhMethodId:en,enMethodId:zh}]),'23514');
      expectState(sql,pairRevision(1,1,[{...record,unknown:true}]),'23514');
      expectState(sql,pairRevision(1,1,[{...record,id:bobPair}]),'23514');
      expectState(sql,pairRevision(1,1,[{...record,id:bobPair,projectId:bobProject}],{target:bobSite,person:bob}),'23514');
      sql(pairRevision(1,1,[record])+';');
      sql(`INSERT INTO site_private.resume_text_revisions VALUES
        (${literal(site)},'projects',2,${json({entries:[projectRow(project,[zhOther,zh],[enOther,en])]})}),
        (${literal(site)},'projects',3,${json({entries:[projectRow(project,[zhOther],[enOther,en])]})});`);
      sql(pairRevision(2,2,[record])+';');
      expectState(sql,pairRevision(3,3,[record]),'23514');
      sql(pairRevision(3,3,[])+';');
      const expected=parse(sql(readback));
      assert.deepEqual(expected.rls,tables.map(table=>[table,true,true,'ecv_s3_owner']));
      assert.deepEqual(expected.pairs.map(row=>row.pairs),[[record],[record],[]]);
      verifyClosed(sql);

      const archive=join(source.root,'foundation.dump');
      source.recoveryCommand('pg_dump',db,['--format=custom','--file='+archive]);
      const archiveReceipt=backupShape(archive);
      source.stop();
      restore=dbTarget('j2-a-'+suffix,tools,{sql(){}});
      assert.notEqual(restore.start(),sourcePin);
      restore.query(roleSql+'CREATE DATABASE '+db+';');
      const staged=join(restore.root,'restore.dump');
      stageVerifiedBackup(archive,archiveReceipt,staged);
      restore.recoveryCommand('pg_restore',db,['--exit-on-error','--single-transaction',staged]);
      const readRestored=statement=>restore.queryDatabase(db,statement);
      assert.deepEqual(parse(readRestored(readback)),expected);
      verifyClosed(readRestored);
    }finally{
      const cleanupErrors=[];
      for(const target of [restore,source].filter(Boolean)){
        try{
          target.stop();
          target.remove();
          assert.equal(existsSync(target.root),false);
        }catch(error){cleanupErrors.push(error);}
      }
      if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'J5_LOCAL_TARGET_CLEANUP');
    }
  });
