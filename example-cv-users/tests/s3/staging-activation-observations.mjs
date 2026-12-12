// B2 only. Compare independent observations; never import an installer or run SQL.
// Keys, sites, sessions and connections below are run-local labels, not secrets.
import assert from 'node:assert/strict';
import {setupFingerprint,readOwnerSetupCall} from '../../lib/site/owner-setup-contract.ts';

const empty={domains:[],settings:[],receipts:[]};
function label(value){assert.match(value,/^[a-z0-9-]{1,64}$/);}
function unchanged(before,after){
  assert.deepEqual(after,before);
  assert.deepEqual(after.publication,{state:'unpublished',snapshot:null,revision:0});
}

// Two independent cases. Keep both within the existing two-connection pool.
export async function compareActivation({sameKey,sameSlug}){
  await compareCase(sameKey,true);
  await compareCase(sameSlug,false);
}

async function compareCase(run,sameOwner){
  const {winner,loser,request,overlap,rollback,stop,exit}=run;
  const samples=[winner,loser,rollback,stop,exit];
  const writers=new Set([overlap.otherWriter,...samples.map(s=>s.writer)]);
  assert.equal(writers.size,2,'expected only the two concurrent application writers');
  for(const writer of writers)label(writer);
  for(const {reader} of samples){
    label(reader);
    assert.ok(!writers.has(reader));
  }
  assert.ok(samples.slice(0,-1).every(s=>s.reader!==exit.reader));
  assert.notEqual(winner.writer,overlap.otherWriter);
  if(!sameOwner)assert.equal(loser.writer,overlap.otherWriter);
  const {site,owner,session}=winner.before;
  for(const key of ['owner','site','session']){
    label(winner.before[key]);
    label(loser.before[key]);
    assert.notEqual(winner.before[key],loser.before[key]);
  }
  for(const account of [winner,loser]){
    assert.equal(account.before.origin,'stage39');
    assert.equal(account.before.siteCount,1);
    assert.deepEqual(account.before.setup,empty);
    assert.match(account.before.history,/^[a-f0-9]{64}$/);
    assert.match(account.before.bilingualDrafts,/^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(account.before.revisions)&&account.before.revisions>0);
  }
  readOwnerSetupCall({action:'create',args:request});
  const {slug,name,contentLanguage,requestId}=request;
  const fingerprint=await setupFingerprint(request);
  const created={state:'created',siteId:site,requestId};
  const receipt={site,owner,session,requestId,fingerprint};
  const setup={
    domains:[{site,slug,hostname:slug+'.sites.example.test',primary:true,verified:false,kind:'test',state:'reserved'}],
    settings:[{site,defaultLocale:contentLanguage}],receipts:[receipt],
  };
  assert.deepEqual(winner.initialStatus,{state:'private',siteId:site,creationEnabled:true});
  assert.deepEqual(winner.ready,{state:'ready',siteId:site,name,slug,contentLanguage});
  unchanged({...winner.before,setup},winner.after);
  unchanged(loser.before,loser.after);
  // Classify the winner after commit. A timeout is never a conflict.
  const other=sameOwner?request:run.competingRequest;
  readOwnerSetupCall({action:'create',args:other});
  assert.equal(other.slug,slug);
  if(!sameOwner)assert.notEqual(other.requestId,requestId);
  assert.deepEqual(overlap,{otherWriter:overlap.otherWriter,concurrent:true,first:{owner,request,reply:created},
    second:{owner:sameOwner?owner:loser.before.owner,request:other,reply:sameOwner?created:{state:'conflict'}},
    committedActivations:1});
  assert.deepEqual(winner.retry,{lostReply:true,resolve:created,replay:created,changedInput:'conflict',
    anotherKey:'conflict',unknownKey:'unknown',committedActivations:1});
  // Require an observation of the third write failing, not just a slug conflict.
  assert.deepEqual(rollback.attempt,{site:loser.before.site,failedAt:'receipt',transaction:'aborted',
    domainAttempted:true,settingsAttempted:true});
  unchanged(loser.before,rollback.after);
  assert.deepEqual(stop.status,{state:'private',siteId:loser.before.site,creationEnabled:false});
  assert.deepEqual(stop.fresh,{state:'closed'});
  assert.deepEqual(stop.existing,created);
  unchanged(loser.before,stop.loser);
  unchanged(winner.after,stop.winner);
  assert.deepEqual(exit.phaseOne,{closed:true,sessions:0,scope:0,logins:0});
  assert.deepEqual(exit.stagingClosed,[true]);
  assert.deepEqual(exit.reconciliation,{original:{...receipt,result:'receipt_matched'},
    changedSession:'unknown',changedFingerprint:'unknown',loser:'unknown'});
  unchanged(winner.after,exit.winner);
  unchanged(loser.before,exit.loser);
}
