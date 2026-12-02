import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {textSections} from '../lib/editor/resume-text.ts';
import {assetObjectKey} from '../lib/business/asset-protocol.mjs';
import {assetMime} from '../lib/assets/contract.ts';
import {nativeBinaries,safeEnv,sha256} from '../scripts/j1-a/inputs.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';
import {literal} from '../scripts/j1-a/sql.mjs';
import {assertCompleteRecoveryIdentities,recoveryTools} from '../scripts/j2/native-recovery.mjs';
import {bindJ2JointRecoverySource} from '../scripts/j2/joint-recovery-source.mjs';
import {closedObjectTransfer} from '../scripts/j2/closed-object-transfer.mjs';
import {runJ2CompleteBusinessRecovery} from '../scripts/j2/complete-business-recovery.mjs';
import {verifyJ2BusinessRecoveryPoint} from '../scripts/j2/business-recovery-point.mjs';
import {j2BusinessRecoverySql,readJ2BusinessRecovery} from '../scripts/j2/business-recovery-observations.mjs';

function fixture(){
  const siteIds=[randomUUID(),randomUUID()];
  const dump=Buffer.from('PGDMP synthetic archive bytes');
  const binding={id:randomUUID(),sourceCluster:sha256('synthetic source'),restoreCluster:sha256('synthetic restore'),
    snapshotSHA256:sha256('synthetic database snapshot token'),siteIds,dumpSHA256:sha256(dump)};
  const files=new Map();
  const assets=siteIds.map((siteId,index)=>{
    const bytes=Buffer.from('fixture object version '+index);
    const assetId=randomUUID(),objectVersion=randomUUID(),nativeVersion=randomUUID();
    files.set([siteId,assetId,objectVersion,nativeVersion].join('/'),bytes);
    return {siteId,assetId,objectVersion,nativeVersion,kind:index?'pdf-en':'avatar',size:bytes.length,sha256:sha256(bytes)};
  });
  const record=(rows,value)=>({rows,sha256:sha256(JSON.stringify(value))});
  const outbox={domain:'outbox',siteId:siteIds[0],id:randomUUID(),state:'unknown',attempts:1,reservedUnits:0};
  const ai={domain:'aiLedger',siteId:siteIds[1],id:randomUUID(),state:'unknown',attempts:1,reservedUnits:31500};
  const domains={
    text:record(20,{locales:['zh','en'],allTenSections:true}),appearance:record(2,[1,2]),
    methodPairs:record(2,[siteIds[0],1]),files:record(assets.length,{assets,history:['assigned','removed']}),
    history:record(2,[1,2]),publication:record(2,{pointer:4,snapshot:randomUUID()}),
    outbox:{...record(1,outbox),unknown:1},shares:record(2,{states:['revoked','expired']}),
    aiLedger:{...record(1,ai),unknown:1},
  };
  const draftBases=siteIds.map((siteId,index)=>({siteId,introduction:index,appearance:index,methodPairs:index,files:index,
    sections:Object.fromEntries(textSections.map((section,revision)=>[section,revision]))}));
  const base={pointId:binding.id,snapshotSHA256:binding.snapshotSHA256,draftBases,
    gates:{business:false,text:false,outbox:false,files:false,history:false,publication:false,shareOwner:false,shareReader:false,ai:false},
    authority:{sessions:0,refreshTokens:0,activeGrants:0,activeGenerations:0,activePermits:0,activeLeases:0,
      liveShareCredentials:0,temporaryRoles:0,dispatchers:0,otherConnections:0},
    domains,assets,unknown:[outbox,ai]};
  const before=structuredClone({...base,stage:'source-before',cluster:binding.sourceCluster});
  const after=structuredClone({...base,stage:'source-after',cluster:binding.sourceCluster});
  const restored=structuredClone({...base,stage:'restore-closed',cluster:binding.restoreCluster});
  return {binding,evidence:{before,after,restored,originalDump:dump,restoreInput:Buffer.from(dump),sourceFiles:files,
    restoreFiles:new Map([...files].map(([key,bytes])=>[key,Buffer.from(bytes)]))}};
}

test('J2-C2 recovery point binds a closed source, an independent closed restore and the same file versions',()=>{
  const {binding,evidence}=fixture();
  evidence.restored.assets.reverse();
  evidence.restored.draftBases.reverse();
  evidence.restored.unknown.reverse();
  assert.deepEqual(verifyJ2BusinessRecoveryPoint(binding,evidence),{
    pointId:binding.id,dumpSHA256:binding.dumpSHA256,domains:9,files:2,unknownOutbox:1,unknownAi:1,
  });
});

test('J2-C2 rejects mixed snapshots, changed dumps, same-cluster restores and a drifted source',()=>{
  for(const [mutate,code] of [
    [({evidence})=>{evidence.restored.snapshotSHA256=sha256('different snapshot');},'J2_C2_OBSERVATION_BINDING'],
    [({binding})=>{binding.restoreCluster=binding.sourceCluster;},'J2_C2_POINT_IDENTITY'],
    [({evidence})=>{evidence.restoreInput[5]^=1;},'J2_C2_DUMP_BYTES'],
    [({evidence})=>{evidence.after.domains.text.sha256=sha256('modified source');},'J2_C2_SOURCE_DRIFT'],
    [({evidence})=>{evidence.restored.domains.history.sha256=sha256('modified history');},'J2_C2_RESTORE_DRIFT'],
    [({evidence})=>{evidence.restored.domains.publication.rows=0;},'J2_C2_DOMAIN_COVERAGE'],
    [({evidence})=>{evidence.restored.draftBases.pop();},'J2_C2_SITE_SCOPE'],
    [({evidence})=>{delete evidence.restored.draftBases[0].sections.projects;},'INVALID_INPUT'],
    [({evidence})=>{evidence.restored.draftBases[0].files=-1;},'J2_C2_REVISION_VECTOR'],
    [({evidence})=>{evidence.restored.draftBases[0].appearance++;},'J2_C2_RESTORE_DRIFT'],
  ]){
    const state=fixture();
    mutate(state);
    assert.throws(()=>verifyJ2BusinessRecoveryPoint(state.binding,state.evidence),new RegExp(code));
  }
});

test('J2-C2 rejects open gates, inherited authority, redispatch drift and dropped reservations',()=>{
  for(const [mutate,code] of [
    [row=>{row.gates.shareReader=true;},'J2_C2_GATE_OPEN'],
    [row=>{row.authority.sessions=1;},'J2_C2_AUTHORITY_RESIDUE'],
    [row=>{row.authority.liveShareCredentials=1;},'J2_C2_AUTHORITY_RESIDUE'],
    [row=>{row.authority.dispatchers=1;},'J2_C2_AUTHORITY_RESIDUE'],
    [row=>{row.unknown[0].attempts++;},'J2_C2_RESTORE_DRIFT'],
    [row=>{row.unknown[1].reservedUnits=0;},'J2_C2_UNKNOWN_RESERVE'],
    [row=>{row.unknown.pop();},'J2_C2_UNKNOWN_COVERAGE'],
    [row=>{row.unknown[0].state='pending';},'J2_C2_UNKNOWN_HOLD'],
  ]){
    const {binding,evidence}=fixture();
    mutate(evidence.restored);
    assert.throws(()=>verifyJ2BusinessRecoveryPoint(binding,evidence),new RegExp(code));
  }
});

test('J2-C2 rejects a wrong native version, changed same-length bytes, or incomplete file evidence',()=>{
  for(const [mutate,code] of [
    [state=>{state.restored.assets[0].nativeVersion=randomUUID();},'J2_C2_FILE_SET'],
    [state=>{state.restored.assets.push(state.restored.assets[0]);},'J2_C2_DUPLICATE_FILE'],
    [state=>{
      const key=state.restoreFiles.keys().next().value;
      state.restoreFiles.get(key)[0]^=1;
    },'J2_C2_FILE_BYTES'],
    [state=>{state.restoreFiles.clear();},'J2_C2_FILE_SET'],
    [state=>{state.restored.domains.files.rows++;},'J2_C2_FILE_COVERAGE'],
  ]){
    const {binding,evidence}=fixture();
    mutate(evidence);
    assert.throws(()=>verifyJ2BusinessRecoveryPoint(binding,evidence),new RegExp(code));
  }
});


test('J2-C2 checks source registration XID and retains restored native version provenance',()=>{
  const {binding,evidence:{before:{gates,authority}}}=fixture();
  for(const stage of ['source-before','source-after','restore-closed']){
    readJ2BusinessRecovery({pointId:binding.id,cluster:binding.sourceCluster,snapshotSHA256:binding.snapshotSHA256,
      siteIds:binding.siteIds,stage,observe(sql){
        assert.match(sql,/s49_native_creations n ON \(n.permit_id,n.native_version\)=\(p.id,r.native_version\)/);
        assert.match(sql,/a.state\)=\(p.site_id,p.prepare_key,p.asset_id,'ready'\)/);
        assert.match(sql,/o.archived_at IS NULL AND NOT o.is_delete_marker/);
        assert.match(sql,/has_function_privilege\(r.oid,f.oid,'EXECUTE'\)/);
        assert.match(sql,/'ecv_j6_anonymous_login'/);
        assert.match(sql,/OR rolname='ecv_j6_stock_media_lookup'/);
        assert.match(sql,/polname='j6_stock_private_bucket_lookup'/);
        assert.match(sql,/to_jsonb\(j\)->>'closes_at'\) IS NULL/);
        assert.equal(sql.includes("pg_xact_status(n.registry_xid)='committed'"),stage!=='restore-closed');
        assert.equal(sql.includes('o.xmin::text='),stage!=='restore-closed');
        return JSON.stringify({guard:true,gates,authority,assets:[]});
      }});
  }
});

test('J2-C2 pins a reused joint source adapter to the exact new cluster and matching restore suffix',()=>{
  const {binding}=fixture(),mark='71fa20d99adca52e';
  const source={run:'j6-c-'+mark,database:'ecv_s49_r02',local:true,identity:binding.sourceCluster};
  const restore={run:'j2-a-'+mark,database:source.database,local:true,identity:binding.restoreCluster};
  assert.doesNotThrow(()=>assertCompleteRecoveryIdentities(source,restore));
  assert.throws(()=>assertCompleteRecoveryIdentities(source,{...restore,run:'j2-a-'+'0'.repeat(16)}),/J2_C2_JOINT_RESTORE_PIN/);
  assert.throws(()=>assertCompleteRecoveryIdentities(source,{...restore,identity:source.identity}),/J2_C2_JOINT_DIFFERENT_CLUSTER/);
  assert.throws(()=>assertCompleteRecoveryIdentities({...source,local:false},restore),/J2_C2_JOINT_LOCAL_ONLY/);
  const args={siteIds:binding.siteIds,cluster:source.identity,expectedRun:source.run};
  assert.ok(j2BusinessRecoverySql(args).includes("current_setting('j1a.run',true) ='"+source.run+"'"));
  assert.throws(()=>j2BusinessRecoverySql({...args,sourceWitness:false}),/J2_C2_EXPECTED_RUN/);
});

test('J2-C2 rejects an unrelated native endpoint before opening source observations',async()=>{
  await assert.rejects(bindJ2JointRecoverySource({run:'j6-c-'+'0'.repeat(16),identity:'1'.repeat(64),
    target:{root:'/private/tmp/ecv-unrelated',queryDatabase:()=>assert.fail('opened unrelated target')},take:()=>{}}),
  /J2_C2_SOURCE_PATH/);
});

test('J2-C2 rejects incomplete gate or authority observations before returning a recovery point',()=>{
  const {binding,evidence:{before:{gates,authority}}}=fixture();
  for(const value of [{gates:{},authority},{gates,authority:{}}]){
    assert.throws(()=>readJ2BusinessRecovery({pointId:binding.id,cluster:binding.sourceCluster,
      snapshotSHA256:binding.snapshotSHA256,siteIds:binding.siteIds,stage:'source-before',
      observe:()=>JSON.stringify({guard:true,...value})}));
  }
});

const nativeConfig=process.env.J5_TEST_PG_TOOLS;
test('J2-C2 development adapter uses the exported PostgreSQL snapshot for observation and dump', {
  skip:process.platform!=='darwin'||!nativeConfig,timeout:50_000,
},async()=>{
  const {binding}=JSON.parse(readFileSync(nativeConfig,'utf8'));
  const pinned=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([key,entry])=>[key,entry.path])));
  const tools={...pinned,...recoveryTools(pinned.psql)};
  const name=randomBytes(8).toString('hex');
  const source=dbTarget('j2-b-'+name,tools,{sql(){}});
  const restore=dbTarget('j2-a-'+name,tools,{sql(){}});
  const database='ecv_s49_r02';
  const {binding:point,evidence}=fixture();
  const base=evidence.before;
  const json=value=>literal(JSON.stringify(value))+'::jsonb';
  const sourceSql=statement=>source.queryDatabase(database,statement);
  const array=rows=>rows.map(row=>'('+row.join(',')+')').join(',');
  const domains=Object.fromEntries(Object.entries(base.domains).map(([key])=>[key,
    key==='files'?base.assets:key==='outbox'||key==='aiLedger'?base.unknown.filter(row=>row.domain===key):
      base.draftBases.map(row=>({siteId:row.siteId,revision:row.introduction,domain:key,synthetic:true}))]));
  const fileKey=row=>[row.siteId,row.assetId,row.objectVersion,row.nativeVersion].join('/');
  const observed=(target,expectedRun)=>requested=>{
    const snapshot=requested.match(/^SET TRANSACTION SNAPSHOT '[0-9A-F-]+';$/m)?.[0]??'';
    return target.queryDatabase(database,`
      BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
      ${snapshot}
      SELECT json_build_object(
        'guard',current_setting('j1a.run')=${literal(expectedRun)} AND current_database()='ecv_s49_r02'
          AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL,
        'draftBases',(SELECT jsonb_agg(payload ORDER BY id) FROM basis),
        'gates',(SELECT jsonb_object_agg(name,open) FROM gates),
        'authority',(SELECT jsonb_object_agg(name,active) FROM authority),
        'assets',(SELECT jsonb_agg(payload ORDER BY id) FROM domain_rows WHERE domain='files'),
        'unknown',(SELECT jsonb_agg(payload ORDER BY id) FROM domain_rows WHERE payload->>'state'='unknown'),
        'domains',(SELECT jsonb_object_agg(domain,json) FROM (
          SELECT domain,jsonb_build_object('rows',count(*),'sha256',encode(sha256(
            convert_to(jsonb_agg(payload ORDER BY id)::text,'UTF8')),'hex')) ||
              CASE WHEN domain IN ('outbox','aiLedger') THEN jsonb_build_object('unknown',
                count(*) FILTER(WHERE payload->>'state'='unknown')) ELSE '{}'::jsonb END AS json
          FROM domain_rows GROUP BY domain
        ) counts));
      ROLLBACK;`);
  };
  try{
    source.start();
    source.query('CREATE DATABASE '+database+';');
    sourceSql(`CREATE TABLE basis(id uuid PRIMARY KEY,payload jsonb NOT NULL);
      CREATE TABLE gates(name text PRIMARY KEY,open boolean NOT NULL CHECK(NOT open));
      CREATE TABLE authority(name text PRIMARY KEY,active bigint NOT NULL CHECK(active=0));
      CREATE TABLE domain_rows(domain text,id text,payload jsonb NOT NULL,PRIMARY KEY(domain,id));
      INSERT INTO basis VALUES ${array(base.draftBases.map(row=>[literal(row.siteId),json(row)]))};
      INSERT INTO gates VALUES ${array(Object.keys(base.gates).map(key=>[literal(key),'false']))};
      INSERT INTO authority VALUES ${array(Object.keys(base.authority).map(key=>[literal(key),'0']))};
      INSERT INTO domain_rows VALUES ${array(Object.entries(domains).flatMap(([domain,rows])=>
        rows.map((row,index)=>[literal(domain),literal(String(index)),json(row)])))};`);
    const tenant='j2-b-'+name;
    for(const row of base.assets){
      const mime=assetMime(row.kind);
      const object=assetObjectKey({site_id:row.siteId,asset_id:row.assetId,object_version:row.objectVersion,mime_type:mime});
      const path=join(source.root,'objects',tenant,tenant,'users-site-assets-private',object,row.nativeVersion);
      mkdirSync(dirname(path),{recursive:true,mode:0o700});
      writeFileSync(path,evidence.sourceFiles.get(fileKey(row)),{mode:0o600,flag:'wx'});
      execFileSync('/usr/bin/xattr',['-w','com.apple.metadata.supabase.content-type',mime,path],{env:safeEnv,timeout:2000});
    }
    restore.start();
    restore.query('CREATE DATABASE '+database+';');
    const bind=(target,run)=>({target,observe:observed(target,run),recoveryPin:()=>JSON.parse(target.queryDatabase(database,`
      SELECT json_build_object('run',current_setting('j1a.run'),'local',inet_server_addr() IS NULL,
        'database',current_database(),'identity',encode(sha256(convert_to((SELECT system_identifier::text
        FROM pg_control_system())||'/'||(SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'));`))});
    const records=[];
    const verified=await runJ2CompleteBusinessRecovery({pointId:point.id,siteIds:point.siteIds,psql:pinned.psql,
      source:bind(source,tenant),restore:{...bind(restore,'j2-a-'+name),
        assertEmptyClosed(){assert.equal(restore.queryDatabase(database,"SELECT to_regclass('basis') IS NULL;").trim(),'t');},
        restoreFoundation(stage){
          const restorePath=join(restore.root,'restore.dump');
          stage(restorePath);
          restore.recoveryCommand('pg_restore',database,['--exit-on-error','--single-transaction',restorePath]);
        }},persist:record=>records.push(record)});
    assert.deepEqual(records.map(row=>row.stage),['source-verified','restore-closed-verified']);
    assert.notEqual(records[0].binding.sourceCluster,records[1].cluster);
    assert.equal(records[0].binding.snapshotSHA256,records[1].snapshotSHA256);
    assert.deepEqual(records[0].observed,records[1].observed);
    assert.equal(records[1].observed.assets.length,2);
    assert.ok(records[1].observed.unknown.some(row=>row.domain==='aiLedger'&&row.reservedUnits===31500));
    assert.deepEqual(verified,{pointId:point.id,dumpSHA256:records[0].binding.dumpSHA256,domains:9,files:2,unknownOutbox:1,unknownAi:1});
  }finally{
    for(const target of [restore,source]){target.stop();target.remove();}
  }
});


test('J2-C2 closed object transfer preserves exactly the native bytes and content type', {
  skip:process.platform!=='darwin',
},()=>{
  const sourceRoot=mkdtempSync('/private/tmp/ecv-j2b-');
  const restoreRoot=mkdtempSync('/private/tmp/ecv-j2a-');
  const tenant='j2-b-'+randomBytes(8).toString('hex');
  const {evidence}=fixture();
  const rows=evidence.before.assets;
  const findKey=row=>[row.siteId,row.assetId,row.objectVersion,row.nativeVersion].join('/');
  try{
    for(const row of rows){
      const mime=assetMime(row.kind);
      const object=assetObjectKey({site_id:row.siteId,asset_id:row.assetId,object_version:row.objectVersion,mime_type:mime});
      const path=join(sourceRoot,'objects',tenant,tenant,'users-site-assets-private',object,row.nativeVersion);
      mkdirSync(dirname(path),{recursive:true,mode:0o700});
      writeFileSync(path,evidence.sourceFiles.get(findKey(row)),{flag:'wx',mode:0o600});
      execFileSync('/usr/bin/xattr',['-w','com.apple.metadata.supabase.content-type',mime,path],
        {env:safeEnv,timeout:2000});
    }
    const transfer=closedObjectTransfer({sourceRoot,restoreRoot,tenant});
    const source=transfer.readSource(rows);
    assert.deepEqual(source,evidence.sourceFiles);
    transfer.stageRestored(rows,source);
    assert.deepEqual(transfer.readRestored(rows),source);
    assert.throws(()=>transfer.stageRestored(rows,source),/J2_C2_OBJECT_DESTINATION/);
  }finally{
    rmSync(sourceRoot,{recursive:true,force:true});
    rmSync(restoreRoot,{recursive:true,force:true});
  }
});
