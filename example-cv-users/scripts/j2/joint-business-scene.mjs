import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {checkedFile,nativeBinaries} from '../j1-a/inputs.mjs';
import {j6aSceneId} from '../j6/native-target.mjs';
import {createNativeSceneMeter} from '../j5/scene-budget.mjs';
import {j6cBudget} from '../j6/media-scene-budget.mjs';
import {openJ6BJournal} from '../j6/media-scene-evidence.mjs';
import {runJ6CNativeScene} from '../j6/native-share-scene.mjs';
import {applyInstallPlan,loadInstallPlan} from './install-plan.mjs';
import {stockStorageInputs} from './stock-storage.mjs';
import {nativeInstallDriver} from './native.mjs';
import {recoveryTools} from './native-recovery.mjs';
import {runJ2CompleteBusinessRecovery} from './complete-business-recovery.mjs';

const sourceBudget=Object.freeze({
  durationSeconds:{normal:420,reserve:180},
  normal:{...j6cBudget.normal,http:750,sql:228,keyReads:26,worker:200,auth:60,binding:140,rpc:165,storage:56,
    tls:12,browser:0,nativeWrites:84,deliveries:1,mockProviderResponses:1,
    outboxClaim:3,outboxRead:0,outboxStart:1,outboxFinish:1,outboxFail:0,outboxUnknown:1},
  reserve:{...j6cBudget.reserve,http:400,sql:50,keyReads:14,mockProviderResponses:0},
});
const restoreBudget=Object.freeze({
  durationSeconds:{normal:420,reserve:100},
  normal:{http:110,sql:112,storage:55,backups:1,restores:1,safetyMutations:0},
  reserve:{http:90,sql:70,storage:8,backups:0,restores:0,safetyMutations:12},
});

export async function runJ2NativeBusinessScene({run,priorConfig,candidateBase,artifact,directory,signal}){
  assert.match(run,/^j2-c2-[0-9a-f]{16}$/,'J2_C2_DEVELOPMENT_RUN');
  const sourceRun='j6-c-'+run.slice(-16),restoreRun='j2-a-'+run.slice(-16);
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([name,entry])=>[name,entry.path])));
  assert.deepEqual(tools,binding.tools);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  const plan=loadInstallPlan(config);
  assert.equal(plan.entries.length,29);
  const sourceMeter=createNativeSceneMeter(sourceBudget,['worker','auth','binding','rpc','storage','tls'],'J2_C2_SOURCE',undefined,signal);
  const restoreMeter=createNativeSceneMeter(restoreBudget,['storage'],'J2_C2_RESTORE',undefined,signal);
  const journal=openJ6BJournal(directory,sourceRun);
  const log=journal.record;
  let destinationRoot;
  try{
    const verify=await runJ6CNativeScene({run:sourceRun,tools,stock,candidateBase,artifact,signal,
      charge:sourceMeter.take,freeze:sourceMeter.freeze,record:log,recoverySource:{
        async onClosed({installed,siteIds,signal}){
          assert.ok(!signal?.aborted);
          const sourcePin={local:true,run:sourceRun,database:installed.database,identity:installed.identity};
          const restore=nativeInstallDriver({run:restoreRun,inputs:{binding:{tools}},stock,recoveryTools:recoveryTools(tools.psql),
            takeRecovery:restoreMeter.take,interrupted:()=>signal?.aborted===true,
            save(row){if(row.targetRoot)destinationRoot=row.targetRoot;log('restore-foundation',row);}});
          let verified=false;
          try{
            restore.start();
            await applyInstallPlan(plan,restore);
            const destination=restore.completeRecoveryDestination({jointMedia:true});
            const target=installed.target;
            const result=await runJ2CompleteBusinessRecovery({pointId:j6aSceneId(sourceRun,'recovery/point'),siteIds,
              source:{target,recoveryPin:()=>sourcePin,take:restoreMeter.take},
              restore:{...destination,restoreFoundation(stage){
                restoreMeter.take({restores:1});
                return destination.restoreFoundation(stage);
              }},psql:tools.psql,signal,take:restoreMeter.take,persist:row=>log('recovery-point',row)});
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
      restoreUsage:restoreMeter.snapshot(),evidence:journal.path};
  }finally{
    try{log('recovery-usage',{source:sourceMeter.snapshot(),restore:restoreMeter.snapshot()});}
    finally{journal.close();}
  }
}
