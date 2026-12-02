import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,lstatSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {safeEnv,sha256} from '../j1-a/inputs.mjs';
import {literal} from '../j1-a/sql.mjs';
import {backupShape,recoveryTools} from './native-recovery.mjs';

const recoveryDatabase='ecv_s49_r02';
const runSetting=/^(?:j2-b|j6-c)-[0-9a-f]{16}$/;
const snapshotName=/^[0-9A-F]{8}-[0-9A-F]{8}-[0-9]+$/;
const uid=process.getuid();

export async function exportClosedBusinessSnapshot({target,sourceRun,psql,observe},inspect){
  const {root,socket,port}=target;
  assert.match(sourceRun,runSetting,'J2_C2_EXPORT_SOURCE_RUN');
  const joint=sourceRun.startsWith('j6-c-');
  assert.ok(joint?root==='/private/tmp/ecv-'+sourceRun&&socket===join(root,'pgsock')&&port===55478:
    root===socket&&/^\/private\/tmp\/ecv-j2b-[A-Za-z0-9]+$/.test(root)&&port===55471,'J2_C2_EXPORT_TARGET');
  const socketInfo=lstatSync(join(socket,'.s.PGSQL.'+port));
  assert.ok(socketInfo.isSocket()&&socketInfo.uid===uid&&(socketInfo.mode&0o777)===0o700,'J2_C2_EXPORT_SOCKET');
  const tools=recoveryTools(psql);
  const connection=['--no-password','--host='+socket,'--port='+port,'--username=supabase_admin','--dbname='+recoveryDatabase];
  const process=spawn(psql.path,[...connection,'-XqAt','-v','ON_ERROR_STOP=1'],
    {cwd:root,env:{...safeEnv,PGOPTIONS:'-c statement_timeout=20000 -c idle_in_transaction_session_timeout=30000'},
      stdio:['pipe','pipe','ignore']});
  const exited=once(process,'close');
  const lines=createInterface({input:process.stdout,crlfDelay:Infinity});
  const nextLine=lines[Symbol.asyncIterator]();
  process.stdin.on('error',()=>{});
  const stop=setTimeout(()=>process.kill('SIGKILL'),45_000);
  try {
    process.stdin.write(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
      SELECT json_build_object('name',pg_export_snapshot(),'pid',pg_backend_pid(),'run',current_setting('j1a.run'),
        'local',inet_server_addr() IS NULL AND current_setting('listen_addresses')='',
        'id',encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'));\n`);
    const entry=await nextLine.next();
    assert.ok(!entry.done,'J2_C2_EXPORT_SNAPSHOT');
    const {name,run,local,id,pid}=JSON.parse(entry.value);
    assert.ok(snapshotName.test(name)&&run===sourceRun&&local===true&&Number.isSafeInteger(pid)&&pid>1&&/^[0-9a-f]{64}$/.test(id),'J2_C2_EXPORT_IDENTITY');
    const snapshotSHA256=sha256(run+'/'+id+'/'+name);
    let dumped=false;

    const proof=await inspect({
      cluster:id,snapshotSHA256,
      observe(stage){
        assert.ok(['source-before','source-after'].includes(stage),'J2_C2_EXPORT_OBSERVATION');
        // Capture inventory inside the exported snapshot, then check the live
        // closed source independently after the dump to detect source drift.
        const importSnapshot=stage==='source-before'?`SET TRANSACTION SNAPSHOT ${literal(name)};`:'';
        return observe({stage,cluster:id,snapshotSHA256,importSnapshot,exporterPid:pid});
      },
      dump(){
        assert.equal(dumped,false,'J2_C2_EXPORT_USED');
        dumped=true;
        const path=join(root,'business-point.dump');
        assert.equal(existsSync(path),false,'J2_C2_EXPORT_EXISTS');
        writeFileSync(path,'',{flag:'wx',mode:0o600});
        try{
          execFileSync(tools.pg_dump.path,[...connection,'--format=custom','--snapshot='+name,'--file='+path],
            {cwd:root,stdio:'pipe',timeout:25_000,env:{...safeEnv,PGOPTIONS:'-c default_transaction_read_only=on'}});
        }catch{throw Error('J2_C2_PINNED_PG_DUMP');}
        return {path,...backupShape(path)};
      },
    });
    assert.equal(dumped,true,'J2_C2_EXPORT_UNUSED');
    process.stdin.end('ROLLBACK;');
    assert.deepEqual(await exited,[0,null],'J2_C2_EXPORT_EXIT');
    // Keep the verified dump. A dedicated caller stages it into the independent restore target.
    return {cluster:id,snapshotSHA256,proof,tool:{version:tools.pg_dump.version,dump:tools.pg_dump.sha256,restore:tools.pg_restore.sha256}};
  }finally{
    clearTimeout(stop);
    lines.close();
    if(process.exitCode===null&&process.signalCode===null)process.kill('SIGKILL');
    await exited;
  }
}
