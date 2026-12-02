import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {checkedFile,nativeBinaries} from '../j1-a/inputs.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';
import {j5SceneFiles} from '../j5/scene-inputs.mjs';
import {j6aSceneId,j6aSourceInputs,j6NativeTarget} from '../j6/native-target.mjs';
import {createNativeSceneMeter} from '../j5/scene-budget.mjs';
import {j6cBudget} from '../j6/media-scene-budget.mjs';
import {openJ6BJournal} from '../j6/media-scene-evidence.mjs';
import {runJ6CNativeScene} from '../j6/native-share-scene.mjs';
import {applyInstallPlan,loadInstallPlan} from './install-plan.mjs';
import {stockStorageInputs} from './stock-storage.mjs';
import {nativeInstallDriver} from './native.mjs';
import {recoveryTools} from './native-recovery.mjs';
import {runJ2CompleteBusinessRecovery} from './complete-business-recovery.mjs';

export const j2BusinessRun=/^j2-c2-[a-f0-9]{16}$/;
const sourceBudget=Object.freeze({
  durationSeconds:{normal:420,reserve:180},
  normal:{...j6cBudget.normal,http:750,sql:228,keyReads:26,worker:200,auth:60,binding:140,rpc:165,storage:56,
    tls:12,browser:0,nativeWrites:84,deliveries:1,mockProviderResponses:1,
    outboxClaim:3,outboxRead:0,outboxStart:1,outboxFinish:1,outboxFail:0,outboxUnknown:1},
  reserve:{...j6cBudget.reserve,http:400,sql:50,keyReads:14,mockProviderResponses:0},
});
const restoreBudget=Object.freeze({
  durationSeconds:{normal:420,reserve:100},
  normal:{http:110,sql:112,storage:55,backups:1,restores:1,backendReads:2,safetyMutations:0},
  reserve:{http:90,sql:70,storage:8,backups:0,restores:0,backendReads:0,safetyMutations:12},
});

export const j2BusinessBudgets=Object.freeze({source:sourceBudget,restore:restoreBudget});

export function j2BusinessTargets(run){
  assert.match(run,j2BusinessRun,'J2_C2_RUN');
  const suffix=run.slice(-16);
  const source=j6NativeTarget('j6-c-'+suffix), restoreRun='j2-a-'+suffix;
  const root='/private/tmp/ecv-'+restoreRun;
  return {source,restore:{run:restoreRun,root,socket:join(root,'pgsock'),port:55471,database:source.database,postgresTcpListen:false}};
}

export async function j2BusinessInputs(run){
  const {source,restore}=j2BusinessTargets(run);
  const sample=(await j5SceneFiles()).find(file=>file.kind==='pdf-en');
  const labels=['file/upload/pdf-en','file/reference/pdf-en','baseline/introduction/0',
    ...textSections.map(section=>'baseline/section/'+section+'/0'),'recovery/j5-method-pair-revisions',
    'recovery/j5-appearance-revisions','media-version','release/publish','release/withdraw','share/create','share/revoke',
    'recovery/ai-hold','recovery/outbox-dispatcher','recovery/outbox-lease/old','recovery/outbox-lease/current',
    'recovery/outbox-lease/blocked','recovery/point'];
  return {source:j6aSourceInputs(source.run),restore,pdf:{name:sample.name,kind:sample.kind,
    length:sample.bytes.length,sha256:sha256(sample.bytes)},
    originals:Object.fromEntries(labels.map(label=>[label,j6aSceneId(source.run,label)])),
    browserRequests:0,externalRequests:0,backupAttempts:1,restoreAttempts:1};
}

export async function runJ2NativeBusinessScene({run,priorConfig,candidateBase,artifact,directory,signal,formalRecord,expectedRecoveryTools}){
  const targets=j2BusinessTargets(run);
  const sourceRun=targets.source.run,restoreRun=targets.restore.run;
  assert.ok(!existsSync(targets.restore.root),'J2_C2_RESTORE_TARGET_EXISTS');
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([name,entry])=>[name,entry.path])));
  assert.deepEqual(tools,binding.tools);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  const plan=loadInstallPlan(config);
  assert.equal(plan.entries.length,29);
  const sourceMeter=createNativeSceneMeter(sourceBudget,['worker','auth','binding','rpc','storage','tls'],'J2_C2_SOURCE',undefined,signal);
  let restoreMeter;
  const restoreTools=recoveryTools(tools.psql);
  if(expectedRecoveryTools)assert.deepEqual(restoreTools,expectedRecoveryTools,'J2_C2_RECOVERY_TOOL_DRIFT');
  const journal=formalRecord?undefined:openJ6BJournal(directory,run);
  const log=formalRecord??journal.record;
  let destinationRoot;
  try{
    const verify=await runJ6CNativeScene({run:sourceRun,tools,stock,candidateBase,artifact,signal,
      charge:sourceMeter.take,freeze:sourceMeter.freeze,record:log,recoverySource:{
        async onClosed({installed,siteIds,signal}){
          assert.ok(!signal?.aborted);
          restoreMeter=createNativeSceneMeter(restoreBudget,['storage'],'J2_C2_RESTORE',undefined,signal);
          const sourcePin={local:true,run:sourceRun,database:installed.database,identity:installed.identity};
          const restore=nativeInstallDriver({run:restoreRun,inputs:{binding:{tools}},stock,recoveryTools:restoreTools,
            takeRecovery:restoreMeter.take,interrupted:()=>signal?.aborted===true,
            save(row){if(row.targetRoot)destinationRoot=row.targetRoot;log('restore-foundation',row);}});
          let verified=false;
          try{
            restore.start();
            await applyInstallPlan(plan,restore);
            const destination=restore.completeRecoveryDestination({jointMedia:true});
            assert.deepEqual([destination.target.root,destination.target.socket,destination.target.port],
              [targets.restore.root,targets.restore.socket,targets.restore.port],'J2_C2_RESTORE_TARGET_DRIFT');
            const target=installed.target;
            const result=await runJ2CompleteBusinessRecovery({pointId:j6aSceneId(sourceRun,'recovery/point'),siteIds,
              source:{target,recoveryPin:()=>sourcePin,take:restoreMeter.take},
              restore:{...destination,restoreFoundation(stage){
                restoreMeter.take({restores:1});
                return destination.restoreFoundation(stage);
              }},psql:tools.psql,stock,signal,take:restoreMeter.take,persist:row=>log('recovery-point',row)});
            verified=true;
            return result;
          }finally{
            restoreMeter.freeze();
            const cleanup=await restore.close(verified);
            const removed=destinationRoot!==undefined&&!existsSync(destinationRoot);
            log('restore-retirement',{verified:cleanup.verified,removed,cleanup});
            assert.ok(cleanup.verified&&(!verified||removed),'J2_C2_RESTORE_SAFETY_RETIREMENT');
          }
        },
      }});
    return {outcome:'J2_C2_DEVELOPMENT_PASS_CLEANED',verify,sourceUsage:sourceMeter.snapshot(),
      restoreUsage:restoreMeter?.snapshot(),evidence:journal?.path};
  }finally{
    try{log('recovery-usage',{source:sourceMeter.snapshot(),restore:restoreMeter?.snapshot()});}
    finally{journal?.close();}
  }
}
