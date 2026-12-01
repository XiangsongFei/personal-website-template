import assert from 'node:assert/strict';
import {existsSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {backupShape,stageVerifiedBackup} from '../j2/native-recovery.mjs';
import {readJ4RecoveryCatalog} from './catalog-recovery.mjs';
import {copyStoppedFileBackend} from './file-backup.mjs';

export async function archiveClosedJ4Source({run,foundation,nativeRun,sites,meter}){
  assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_SOURCE_ARCHIVE_RUN');
  const root='/private/tmp/ecv-'+run;
  const {target,identity,database}=foundation;
  assert.equal(target.root,root);
  assert.equal(target.socket,join(root,'pgsock'));
  assert.equal(target.restSocket,join(root,'rest.sock'));
  assert.equal(database,'ecv_s49_r02');
  assert.ok(!existsSync(target.restSocket)&&await portClosed(19442)&&await portClosed(19443),'J4_SOURCE_ARCHIVE_ACTIVE_SERVICES');
  function catalog(){
    meter.take({sql:1});
    return JSON.parse(target.queryDatabase(database,readJ4RecoveryCatalog({run,label:'source',identity,nativeRun,sites})));
  }
  const source=catalog();
  assert.equal(source.assets,source.rows.length,'J4_SOURCE_ARCHIVE_UNBOUND_ASSET');
  assert.equal(source.registry,source.rows.length,'J4_SOURCE_ARCHIVE_ORPHANED_OBJECT');
  assert.ok(source.rows.every(row=>row.sourceCommit)&&source.history.every(row=>row.audit&&row.receipt),'J4_SOURCE_ARCHIVE_RECEIPTS');
  const archiveRoot=root+'-backup';
  meter.takeClosedBackup();
  mkdirSync(archiveRoot,{mode:0o700});
  const dispose=()=>rmSync(archiveRoot,{recursive:true,force:true});
  try{
    const dump=join(root,'foundation.dump');
    const staged=join(archiveRoot,'foundation.dump');
    writeFileSync(dump,'',{flag:'wx',mode:0o600});
    target.recoveryCommand('pg_dump',database,['--format=custom','--file='+dump]);
    const databaseBackup=backupShape(dump);
    stageVerifiedBackup(dump,databaseBackup,staged);
    const files=copyStoppedFileBackend(run,{source:join(root,'objects'),destination:join(archiveRoot,'objects'),committed:source.rows});
    assert.deepEqual(catalog(),source,'J4_SOURCE_ARCHIVE_CATALOG_CHANGED');
    const proof={database:databaseBackup,files:{count:files.manifest.length,bytes:files.manifest.reduce((n,row)=>n+row.size,0),sha256:files.sha256},
      catalogSha256:sha256(JSON.stringify(source))};
    return {source,staged,files,proof,dispose};
  }catch(error){
    dispose();
    throw error;
  }
}
