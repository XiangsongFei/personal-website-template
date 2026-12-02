import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {assetKind,assetLimit} from '../../lib/assets/contract.ts';
import {exact,uuid} from '../../lib/business/protocol.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';
import {sha256} from '../j1-a/inputs.mjs';

const domains=['text','appearance','methodPairs','files','history','publication','outbox','shares','aiLedger'];
const gates=['business','text','outbox','files','history','publication','shareOwner','shareReader','ai'];
const authority=['sessions','refreshTokens','activeGrants','activeGenerations','activePermits','activeLeases',
  'liveShareCredentials','temporaryRoles','dispatchers','otherConnections'];
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const count=value=>Number.isSafeInteger(value)&&value>=0;

export function assertJ2ClosedBusinessState(gateState,active){
  exact(gateState,gates);
  exact(active,authority);
  assert.ok(gates.every(key=>gateState[key]===false),'J2_C2_GATE_OPEN');
  assert.ok(authority.every(key=>active[key]===0),'J2_C2_AUTHORITY_RESIDUE');
}

function uniqueRows(rows,key,code){
  const byKey=new Map(rows.map(row=>[key(row),row]));
  assert.equal(byKey.size,rows.length,code);
  return [...byKey.keys()].sort().map(identity=>byKey.get(identity));
}

function fileKey(row){
  return [row.siteId,row.assetId,row.objectVersion,row.nativeVersion].join('/');
}

function fileManifest(assets,evidence,sites){
  assert.ok(Array.isArray(assets)&&assets.length>0&&evidence instanceof Map,'J2_C2_FILE_INVENTORY');
  const ordered=uniqueRows(assets,fileKey,'J2_C2_DUPLICATE_FILE');
  assert.ok(isDeepStrictEqual([...evidence.keys()].sort(),ordered.map(fileKey)),'J2_C2_FILE_SET');
  for(const row of ordered){
    const {siteId,assetId,objectVersion,nativeVersion,kind,size,sha256:checksum}=
      exact(row,['siteId','assetId','objectVersion','nativeVersion','kind','size','sha256']);
    assert.ok(sites.includes(siteId)&&[assetId,objectVersion,nativeVersion].every(uuid)&&assetKind(kind)&&
      count(size)&&size>0&&size<=assetLimit(kind)&&hash(checksum),'J2_C2_FILE_SCOPE');
    const bytes=evidence.get(fileKey(row));
    assert.ok(Buffer.isBuffer(bytes)&&bytes.length===size&&sha256(bytes)===checksum,'J2_C2_FILE_BYTES');
  }
  return ordered;
}

function observe(point,stage,cluster,observation,bytes){
  const {pointId,snapshotSHA256,gates:gateState,authority:active,domains:checks,draftBases,assets,unknown}=
    exact(observation,['stage','cluster','pointId','snapshotSHA256','gates','authority','domains','draftBases','assets','unknown']);
  assert.ok(observation.stage===stage&&observation.cluster===cluster&&pointId===point.id&&
    snapshotSHA256===point.snapshotSHA256,'J2_C2_OBSERVATION_BINDING');
  assert.ok(Array.isArray(draftBases),'J2_C2_SITE_SCOPE');
  const bases=uniqueRows(draftBases,row=>row.siteId,'J2_C2_SITE_SCOPE');
  assert.ok(isDeepStrictEqual(bases.map(row=>row.siteId),point.siteIds),'J2_C2_SITE_SCOPE');
  for(const row of bases){
    const {introduction,sections,appearance,methodPairs,files}=
      exact(row,['siteId','introduction','sections','appearance','methodPairs','files']);
    exact(sections,textSections);
    assert.ok([introduction,appearance,methodPairs,files,...Object.values(sections)].every(count),'J2_C2_REVISION_VECTOR');
  }
  assertJ2ClosedBusinessState(gateState,active);

  exact(checks,domains);
  for(const key of domains){
    const observed=exact(checks[key],['rows','sha256',...(['outbox','aiLedger'].includes(key)?['unknown']:[])]);
    assert.ok(count(observed.rows)&&observed.rows>0&&hash(observed.sha256),'J2_C2_DOMAIN_COVERAGE');
  }
  assert.ok(Array.isArray(unknown),'J2_C2_UNKNOWN_COVERAGE');
  const holds=uniqueRows(unknown,row=>[row.domain,row.siteId,row.id].join('/'),'J2_C2_DUPLICATE_HOLD');
  for(const {domain,siteId,id,state,attempts,reservedUnits} of holds.map(hold=>
    exact(hold,['domain','siteId','id','state','attempts','reservedUnits']))){
    assert.ok(['outbox','aiLedger'].includes(domain)&&point.siteIds.includes(siteId)&&uuid(id)&&
      state==='unknown'&&count(attempts)&&count(reservedUnits),'J2_C2_UNKNOWN_HOLD');
    assert.ok(domain==='aiLedger'?reservedUnits>0:reservedUnits===0,'J2_C2_UNKNOWN_RESERVE');
  }
  for(const domain of ['outbox','aiLedger']){
    const held=holds.filter(row=>row.domain===domain).length;
    assert.ok(held>0&&held===checks[domain].unknown&&held<=checks[domain].rows,'J2_C2_UNKNOWN_COVERAGE');
  }
  const files=fileManifest(assets,bytes,point.siteIds);
  assert.equal(checks.files.rows,files.length,'J2_C2_FILE_COVERAGE');
  return {domains:checks,bases,files,holds};
}

// The observations must be produced independently on the closed source and
// restore targets. The native exporter still needs to prove one DB snapshot,
// the stopped file backend and the identities supplied to this verifier.
export function verifyJ2BusinessRecoveryPoint(binding,{before,after,restored,originalDump,restoreInput,sourceFiles,restoreFiles}){
  const {id,sourceCluster,restoreCluster,snapshotSHA256,siteIds,dumpSHA256}=
    exact(binding,['id','sourceCluster','restoreCluster','snapshotSHA256','siteIds','dumpSHA256']);
  assert.ok(uuid(id)&&[sourceCluster,restoreCluster,snapshotSHA256,dumpSHA256].every(hash)&&
    sourceCluster!==restoreCluster,'J2_C2_POINT_IDENTITY');
  assert.ok(Array.isArray(siteIds)&&siteIds.length===2&&siteIds.every(uuid)&&siteIds[0]!==siteIds[1],'J2_C2_SITE_SCOPE');
  for(const bytes of [originalDump,restoreInput]){
    assert.ok(Buffer.isBuffer(bytes)&&bytes.length>5&&bytes.subarray(0,5).toString()==='PGDMP'&&sha256(bytes)===dumpSHA256,
      'J2_C2_DUMP_BYTES');
  }
  const point={id,snapshotSHA256,siteIds:siteIds.toSorted()};
  const source=observe(point,'source-before',sourceCluster,before,sourceFiles);
  assert.ok(isDeepStrictEqual(observe(point,'source-after',sourceCluster,after,sourceFiles),source),'J2_C2_SOURCE_DRIFT');
  assert.ok(isDeepStrictEqual(observe(point,'restore-closed',restoreCluster,restored,restoreFiles),source),'J2_C2_RESTORE_DRIFT');
  return {pointId:id,dumpSHA256,domains:Object.keys(source.domains).length,files:source.files.length,
    unknownOutbox:source.domains.outbox.unknown,unknownAi:source.domains.aiLedger.unknown};
}
