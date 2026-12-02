import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {textSections} from '../lib/editor/resume-text.ts';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {verifyJ2BusinessRecoveryPoint} from '../scripts/j2/business-recovery-point.mjs';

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
