import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {nativeBinaries,safeEnv,sha256} from '../scripts/j1-a/inputs.mjs';
import {literal} from '../scripts/j1-a/sql.mjs';
import {applyInstallPlan,loadInstallPlan} from '../scripts/j2/install-plan.mjs';
import {readJ2BusinessRecovery} from '../scripts/j2/business-recovery-observations.mjs';
import {nativeInstallDriver} from '../scripts/j2/native.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;
test('J5 and J6 candidates install over the native closed foundation with ordinary ACLs closed', {
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:110_000,
},async()=>{
  const {binding}=JSON.parse(readFileSync(priorConfig,'utf8'));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const run='j2-a-'+randomBytes(8).toString('hex');
  const entries=[];
  let root;
  const target=nativeInstallDriver({run,inputs:{binding:{tools}},stock,interrupted:()=>false,
    save:changes=>{if(changes.targetRoot)root=changes.targetRoot;},
  });
  let verified=false;
  try{
    target.start();
    const plan=loadInstallPlan({text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')});
    assert.equal(plan.manifest.entries.length,29);
    await applyInstallPlan(plan,target);
    assert.match(root,/^\/private\/tmp\/ecv-j2a-[A-Za-z0-9]+$/);
    assert.ok(lstatSync(join(root,'.s.PGSQL.55471')).isSocket());
    const sql=(input,settings='')=>execFileSync(tools.psql.path,['-XqAt','-v','ON_ERROR_STOP=1','-w','-d','ecv_s49_r02',
      '-U','supabase_admin','-h',root,'-p','55471'],{encoding:'utf8',cwd:root,input,stdio:['pipe','pipe','pipe'],
      env:{...safeEnv,PGOPTIONS:'-c statement_timeout=8000'+settings},timeout:12_000});
    assert.equal(sql("SELECT current_setting('j1a.run'),inet_server_addr() IS NULL;").trim(),run+'|t');
    for(const file of ['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql','03-closed-method-pairs-service.sql',
      '04-closed-site-version-capture.sql','05-closed-private-site-restore.sql','../j6/01-closed-public-release.sql','../j6/02-closed-public-media-lease.sql']){
      const input=readFileSync(new URL('../supabase/candidates/j5/'+file,import.meta.url),'utf8');
      const stage=file.startsWith('../j6/')?'j6':'j5';
      try{sql(input,' -c ecv.'+stage+'_target='+stage+'-closed-local-candidate');}catch(error){
        const first=String(error.stderr).split('\n').find(line=>line.includes('ERROR'));
        throw Error(file+': '+(first??'install failed'));
      }
      entries.push({file,sha256:sha256(input)});
    }
    const observation=JSON.parse(sql(`SELECT json_build_object(
      'native',current_setting('j1a.run')=${literal(run)} AND inet_server_addr() IS NULL,
      'functions',(SELECT count(*) FROM pg_proc WHERE pronamespace='site_api'::regnamespace AND proname LIKE 'j5_owner_%'),
      'acl',NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN pg_roles r WHERE p.pronamespace='site_api'::regnamespace
        AND p.proname LIKE 'j5_owner_%' AND r.rolname IN ('anon','authenticated','service_role','authenticator')
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')),
      'closed',NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE enabled),
      'j6Closed',NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE owner_enabled OR read_enabled)
        AND NOT EXISTS(SELECT FROM site_private.j6_release_material)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE enabled OR reader_uid IS NOT NULL)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
        AND NOT has_function_privilege('anon','site_api.j6_current_public_release(text)','EXECUTE')
        AND NOT has_function_privilege('authenticated','site_api.j6_owner_release(uuid,text,jsonb)','EXECUTE'),
      'files',NOT EXISTS(SELECT FROM storage.objects),
      'sessions',NOT EXISTS(SELECT FROM auth.sessions),
      'grants',NOT EXISTS(SELECT FROM site_private.business_session_grants));`));
    assert.deepEqual(observation,{native:true,functions:4,acl:true,closed:true,j6Closed:true,files:true,sessions:true,grants:true});
    const cluster=sql(`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
      (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`).trim();
    const proof=readJ2BusinessRecovery({observe:sql,pointId:randomUUID(),cluster,
      snapshotSHA256:sha256('empty observer integration '+run),siteIds:[randomUUID(),randomUUID()],stage:'source-before'});
    assert.equal(Object.keys(proof.gates).length,9);
    assert.deepEqual(proof.domains,{});
    assert.deepEqual(proof.assets,[]);
    verified=true;
  }finally{
    const close=await target.close(verified);
    assert.equal(close.verified,true);
    if(verified)assert.equal(existsSync(root),false);
  }
  assert.equal(entries.length,7);
});
