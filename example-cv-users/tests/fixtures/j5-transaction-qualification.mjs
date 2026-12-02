import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {literal} from '../../scripts/j1-a/sql.mjs';
import {j5CatalogFence,j5SceneId} from '../../scripts/j5/native-target.mjs';

export async function verifyJ5TransactionQualification({run,foundation,sql,charge,owners,read,call,confirm,confirmOriginal}){
  const [alice,bob]=owners;
  const {target,stage,database,identity}=foundation;
  const {Client}=createRequire(join(stage.cwd,'package.json'))('pg');
  const fence=j5CatalogFence({run,identity});
  const observe=statement=>{
    charge({sql:1});
    return sql(`BEGIN READ ONLY; ${fence} ${statement} ROLLBACK;`).trim();
  };
  const condition=owner=>'(site_id,owner_uid,owner_sid,business_grant_id)=('+
    [owner.siteId,owner.uid,owner.sid,owner.grantId].map(id=>literal(id)+'::uuid').join(',')+')';
  const receiptKey=requestId=>`SELECT EXISTS(SELECT FROM site_private.j5_restore_receipts
    WHERE request_id=${literal(requestId)}::uuid);`;
  const blocked=`EXISTS(SELECT FROM pg_locks l JOIN pg_stat_activity p ON p.pid=l.pid
    WHERE p.usename='ecv_s3_internal_api_login' AND NOT l.granted AND
      l.relation='site_private.j5_restore_receipts'::regclass AND l.mode='RowExclusiveLock')`;
  const waitsOnHistory=(role,mode)=>`EXISTS(SELECT FROM pg_locks l JOIN pg_stat_activity p ON p.pid=l.pid
    WHERE ${role} AND l.locktype='advisory' AND l.classid=3410 AND l.objid=1 AND l.objsubid=2
      AND NOT l.granted AND l.mode='${mode}')`;
  async function see(predicate,label){
    for(let check=0;check<24;check++){
      if(observe('SELECT '+predicate+';')==='t')return;
      await wait(35);
    }
    assert.fail(label);
  }
  async function connect(name){
    const client=new Client({user:'supabase_admin',database,host:target.socket,port:target.port,password:'',
      application_name:'j5-development-'+name,connectionTimeoutMillis:2000,statement_timeout:4000});
    await client.connect();
    return {
      query(query){
        charge({sql:1});
        return client.query(query);
      },
      close:()=>client.end(),
    };
  }
  const restore=(owner,command)=>call(owner,'j5_owner_private_restore','restore',command);
  const key=label=>j5SceneId(run,'concurrency/'+label);
  const request=(label,sourceVersionId,expected)=>({requestId:key(label),sourceVersionId,expected});

  // Wait near the end of restore, where PostgreSQL is about to insert the
  // receipt. AccessShare remains possible for the original-key lookup.
  const hold=await connect('receipt-barrier'),revoke=await connect('revoker');
  const requests=[];
  try{
    const current=await read(alice);
    const named=await confirm(alice,'j5_owner_site_version','create',{requestId:key('revocation-version'),
      name:'Revocation ordering',expected:current.basis});
    const first=request('restore-first',named.versionId,current.basis);
    const after=request('restore-queued',named.versionId,current.basis);
    await hold.query(`BEGIN; ${fence} LOCK TABLE site_private.j5_restore_receipts IN SHARE MODE;`);
    await revoke.query(`BEGIN; ${fence}`);
    const working=restore(alice,first);
    requests.push(working);
    void working.catch(()=>{});
    await see(blocked,'J5_NATIVE_WRITE_NOT_AT_RECEIPT');
    const revoking=revoke.query('SELECT pg_advisory_xact_lock(3410,1);');
    requests.push(revoking);
    void revoking.catch(()=>{});
    await see(waitsOnHistory("p.application_name='j5-development-revoker'",'ExclusiveLock'),'J5_REVOCATION_DID_NOT_WAIT');
    const later=restore(alice,after);
    requests.push(later);
    void later.catch(()=>{});
    await see(waitsOnHistory("p.usename='ecv_s3_internal_api_login'",'ShareLock'),'J5_NEXT_RESTORE_DID_NOT_WAIT');
    await hold.query('COMMIT;');
    assert.equal((await working).status,200,'J5_QUALIFIED_RESTORE_BEFORE_REVOCATION');
    await revoking;
    assert.equal(observe(receiptKey(first.requestId)),'t');
    await confirmOriginal(first.requestId);
    await revoke.query(`UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp()
      WHERE ${condition(alice)} AND revoked_at IS NULL; COMMIT;`);
    const denied=await later;
    assert.deepEqual([denied.status,(await denied.json()).code],[403,'42501']);
    assert.equal(observe(receiptKey(after.requestId)),'f');

    const bobCurrent=await read(bob);
    const bobNamed=await confirm(bob,'j5_owner_site_version','create',{requestId:key('expiry-version'),
      name:'Qualification expiry',expected:bobCurrent.basis});
    const expires=request('restore-expiry',bobNamed.versionId,bobCurrent.basis);
    const state=()=>observe(`SELECT jsonb_build_object(
      'intro',(SELECT jsonb_agg(to_jsonb(d) ORDER BY site_revision) FROM site_data.draft_revisions d),
      'sections',(SELECT jsonb_agg(to_jsonb(t) ORDER BY site_id,section,revision) FROM site_private.resume_text_revisions t),
      'history',(SELECT count(*) FROM site_private.operation_requests),
      'references',(SELECT count(*) FROM site_private.s49_file_revisions),
      'appearance',(SELECT count(*) FROM site_private.j5_appearance_revisions),
      'pairs',(SELECT count(*) FROM site_private.j5_method_pair_revisions));`);
    const before=state();
    await hold.query(`BEGIN; ${fence} LOCK TABLE site_private.j5_restore_receipts IN SHARE MODE;`);
    await revoke.query(`BEGIN; ${fence}
      UPDATE site_private.s410_history_grants SET expires_at=clock_timestamp()+interval '1200 milliseconds'
      WHERE ${condition(bob)} AND revoked_at IS NULL; COMMIT;`);
    const expiring=restore(bob,expires);
    requests.push(expiring);
    void expiring.catch(()=>{});
    await see(blocked,'J5_EXPIRING_WRITE_NOT_AT_RECEIPT');
    const elapsed=`EXISTS(SELECT FROM site_private.s410_history_grants WHERE ${condition(bob)}
      AND revoked_at IS NULL AND expires_at<=clock_timestamp())`;
    if(observe('SELECT '+elapsed+';')!=='t')await wait(1250);
    await see(elapsed,'J5_DB_QUALIFICATION_NOT_EXPIRED');
    await hold.query('COMMIT;');
    const expired=await expiring;
    assert.deepEqual([expired.status,(await expired.json()).code],[403,'42501']);
    assert.equal(observe(receiptKey(expires.requestId)),'f');
    assert.equal(state(),before,'J5_EXPIRY_ROLLBACK_EFFECTS');
    return {revocationWaitedForCommit:true,queuedRestoreDeniedAfterRevocation:true,
      naturalExpiryDuringRestore:true,expiryRolledBack:true};
  }finally{
    await Promise.allSettled([hold.close(),revoke.close()]);
    await Promise.allSettled(requests);
  }
}
