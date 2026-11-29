import assert from 'node:assert/strict';
import {preflightPublicationBudget} from './budget.mjs';

// Transport and observations are supplied by the offline fixture. This
// sequence does not create services, connect to a database or grant authority.
export async function replayPublication({login,owner,publicSite,history,observed,saveSource,checkJoint,setFault,deny,logout,close}){
  const planned=preflightPublicationBudget();
  const checks=[];
  let actors=[];
  const failures=[];
  async function status(actor,wanted){
    const response=await owner(actor);
    assert.equal(response.status,200);
    const state=await response.json();
    assert.equal(state.status,wanted);
    return state;
  }
  async function command(actor,command,options){
    return owner(actor,{command,...options});
  }
  const checked=(view,revision,extras={})=>({action:'publish',requestId:crypto.randomUUID(),
    publicationRevision:revision,expected:view.savedBasis,snapshotId:null,...extras});
  async function receipt(response){
    assert.equal(response.status,200);
    const value=await response.json();
    assert.equal(value.state,'confirmed');
    return value.receipt;
  }
  async function visible(actor,wanted,headers){
    const response=await publicSite(actor,headers);
    assert.equal(response.status,wanted);
    for(const key of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])
      assert.equal(response.headers.get(key),'no-store');
    assert.equal(response.headers.get('etag'),null);
    assert.equal(response.headers.get('set-cookie'),null);
    return response;
  }
  try{
    const a=await login('alice');
    actors.push(a);
    const b=await login('bob');
    actors.push(b);
    const a0=await status(a,'unpublished'),b0=await status(b,'unpublished');
    await visible(a,404);
    await visible(b,404);

    const original=checked(a0,0);
    await setFault('lose');
    assert.equal((await command(a,original)).status,503);
    const first=await receipt(await command(a,original,{lookup:true}));
    assert.equal(first.requestId,original.requestId);
    assert.equal(first.pointer.revision,1);
    assert.deepEqual(await receipt(await command(a,original)),first);
    assert.equal((await observed(a)).events.length,1);
    checks.push('original-key-after-lost-reply','same-key-replay');

    const other=await receipt(await command(b,checked(b0,0)));
    assert.equal(other.pointer.revision,1);
    const oldText=await (await visible(a,200)).json();
    const otherText=await (await visible(b,200)).json();
    assert.notDeepEqual(oldText,otherText);
    assert.deepEqual(Object.keys(oldText).sort(),['en','zh']);

    const a1=await status(a,'published');
    const noChange=await receipt(await command(a,checked(a1,1)));
    assert.equal(noChange.changed,false);
    assert.equal(noChange.pointer.revision,1);
    assert.equal((await observed(a)).events.length,1);
    const beforeRollback=await observed(a);
    await setFault('failAfterWrite');
    const failed={action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:1};
    assert.equal((await command(a,failed)).status,503);
    await setFault(null);
    assert.deepEqual(await (await command(a,failed,{lookup:true})).json(),{state:'unknown'});
    assert.deepEqual(await observed(a),beforeRollback);
    checks.push('same-content-no-op','independently-observed-rollback');

    await checkJoint(a);
    await saveSource(a);
    const pending=await status(a,'pending-update');
    assert.deepEqual(await (await visible(a,200)).json(),oldText);
    const attempted=await Promise.all([command(a,checked(pending,1)),command(a,checked(pending,1))]);
    assert.deepEqual(attempted.map(row=>row.status).sort(),[200,409]);
    const update=await receipt(attempted.find(row=>row.ok));
    assert.equal(update.pointer.revision,2);
    const updated=await (await visible(a,200)).json();
    assert.notDeepEqual(updated,oldText);
    checks.push('saved-source-separated','full-vector-update','concurrent-cas');

    const withdraw={action:'withdraw',requestId:crypto.randomUUID(),publicationRevision:2};
    const removed=await receipt(await command(a,withdraw));
    assert.equal(removed.pointer.snapshotId,null);
    assert.equal(removed.pointer.revision,3);
    assert.equal((await receipt(await command(a,{...withdraw,requestId:crypto.randomUUID(),publicationRevision:3}))).changed,false);
    await visible(a,404,{'If-None-Match':'"old-active"','If-Modified-Since':'Sat, 28 Nov 2026 10:00:00 GMT'});
    assert.deepEqual(await (await visible(b,200)).json(),otherText);
    checks.push('withdraw-with-cache-validator','other-tenant-still-visible','repeat-withdraw-no-op');

    const withdrawn=await status(a,'withdrawn');
    const stale=checked(withdrawn,3,{snapshotId:first.pointer.snapshotId,snapshotBasis:withdrawn.savedBasis});
    assert.equal((await command(a,stale)).status,403);
    const republished=await receipt(await command(a,checked(withdrawn,3,{
      snapshotId:first.pointer.snapshotId,snapshotBasis:a0.savedBasis,
    })));
    assert.equal(republished.pointer.snapshotId,first.pointer.snapshotId);
    assert.deepEqual(await (await visible(a,200)).json(),oldText);
    const durable=await observed(a);
    assert.deepEqual(durable.events.map(row=>row.action),['publish','update','withdraw','republish']);
    assert.equal(durable.snapshots.length,2);
    assert.deepEqual(durable.outbox.map(row=>row.event),durable.events);
    assert.ok(durable.outbox.every(row=>row.state==='pending'));
    const log=await (await history(a,'activity')).json();
    assert.deepEqual(log.items.map(row=>row.action),['republish','unpublish','update-publication','publish']);
    assert.equal(log.items[0].versionId,log.items[3].versionId);
    assert.equal(log.items[1].versionId,undefined);
    const versions=await (await history(a,'versions')).json();
    assert.deepEqual(versions.items.map(row=>row.id),['publication:2','publication:1']);
    const archived=await (await history(a,'version/publication:2')).json();
    assert.equal(archived.version.kind,'published');
    assert.equal(archived.current,null);
    assert.equal(archived.content.fields.find(x=>x.locale==='en'&&x.key==='name').value,updated.en.name);
    assert.equal((await history(b,'version/publication:2')).status,403);
    checks.push('reviewed-historical-snapshot','audit-without-retry-duplicates','immutable-history-link','outbox-pending');

    assert.equal((await owner(null)).status,401);
    assert.equal((await command(b,original,{target:a.siteId})).status,403);
    await deny('history',true);
    assert.equal((await history(a,'activity')).status,403);
    await status(a,'pending-update');
    await deny('history',false);
    await deny('publication',true);
    assert.equal((await owner(a)).status,403);
    await checkJoint(a);
    assert.equal((await history(a,'activity')).status,200);
    await deny('public',true);
    await visible(a,404);
    await visible(b,404);
    await deny('public',false);
    await visible(b,200);
    await deny('publication',false);
    await logout(a);
    actors=actors.filter(actor=>actor!==a);
    assert.equal((await owner(a)).status,401);
    checks.push('anonymous-and-cross-tenant-denied','independent-history-and-publication','combined-existing-private-text-and-files','same-binding-emergency-gate','revoked-session-denied');
  }catch(error){failures.push(error);}
  const cleanup=await Promise.allSettled(actors.map(async actor=>logout(actor)));
  failures.push(...cleanup.filter(result=>result.status==='rejected').map(result=>result.reason));
  try{await close();}
  catch(error){failures.push(error);}
  if(failures.length===1)throw failures[0];
  if(failures.length>1)throw new AggregateError(failures,'S411_REPLAY_OR_CLEANUP_FAILED');
  return {planned,checks};
}
