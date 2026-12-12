// No connection factory or writer. All application and operator receipts must
// come from separate admitted sources. The CLI only consumes redacted records.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {compareActivation} from '../staging-activation-observations.mjs';

const snapshot=readFileSync(new URL('snapshot.sql',import.meta.url),'utf8');
const hash=value=>createHash('sha256').update(value).digest('hex');

export async function observeSite(reader,uid,sid){
  await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{
    await reader.query("SET LOCAL TIME ZONE 'UTC'");
    const {rows}=await reader.query(snapshot,[uid,sid]);
    assert.equal(rows.length,1,'workspace, saved bilingual introduction or grant not visible');
    const {provenance,...site}=rows[0];
    assert.equal(site.owner,hash(uid));
    assert.equal(site.session,hash(sid));
    // overlay-03's private workspace marker plus independent installation provenance.
    assert.equal(provenance,hash('ecv.private_workspace.v1'));
    return {...site,origin:'stage39'};
  }finally{
    await reader.query('ROLLBACK');
  }
}

// Bundle a single case. Native events supply the writer and reader labels.
// The service capture uses the same SHA-256 labels as the observer for UUIDs
// except synthetic setup request IDs, which the command contract validates.
export function assemble({service,native,operator,snapshots}){
  const {winner,loser,overlap,rollback,stop,exit}=native;
  const {installer,stopOperator,catalogReviewer}=operator.connections;
  const management=[installer,stopOperator,catalogReviewer];
  for(const label of management)assert.match(label,/^[a-z0-9-]{1,64}$/);
  assert.equal(new Set(management).size,3);
  for(const row of [winner,loser,rollback,stop,exit]){
    assert.ok(row.writer&&row.reader);
    assert.ok(!management.includes(row.reader)&&!management.includes(row.writer));
  }
  assert.ok(!management.includes(overlap.otherWriter));
  const labels=({reader,writer})=>({reader,writer});
  const {before,after,afterRollback,afterStop,afterExit}=snapshots;
  return {
    request:service.request,competingRequest:service.competingRequest,
    winner:{...labels(winner),before:before.winner,after:after.winner,
      initialStatus:service.initialStatus,ready:service.ready,
      retry:{...service.retry,committedActivations:native.committedAfterRetry}},
    loser:{...labels(loser),before:before.loser,after:after.loser},
    overlap:{...overlap,first:service.first,second:service.second},
    rollback:{...labels(rollback),attempt:rollback.attempt,after:afterRollback.loser},
    stop:{...labels(stop),status:service.stop.status,fresh:service.stop.fresh,existing:service.stop.existing,
      winner:afterStop.winner,loser:afterStop.loser},
    exit:{...labels(exit),phaseOne:operator.phaseOne,stagingClosed:operator.stagingClosed,
      reconciliation:operator.reconciliation,winner:afterExit.winner,loser:afterExit.loser},
  };
}

export async function compareDirectory(root){
  function load(name){
    const read=key=>JSON.parse(readFileSync(join(root,name,key+'.json'),'utf8'));
    return assemble({service:read('service'),native:read('native'),operator:read('operator'),snapshots:read('snapshots')});
  }
  await compareActivation({sameKey:load('sameKey'),sameSlug:load('sameSlug')});
}

if(import.meta.main){
  assert.equal(process.argv.length,3,'Specify an approved, redacted evidence directory');
  await compareDirectory(process.argv[2]);
  console.log('Observed fields match #193. Source independence and actual admission require separate review.');
}
