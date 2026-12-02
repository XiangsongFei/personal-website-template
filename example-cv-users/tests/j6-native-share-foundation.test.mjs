import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkedFile,nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createJ6AFoundation,installJ6ReleaseQualification,installJ6ShareQualification} from '../scripts/j6/native-foundation.mjs';
import {j6NativeTarget} from '../scripts/j6/native-target.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-C adds its share RPC only on a fresh closed native catalog',{
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:180_000,
},async t=>{
  const run='j6-c-'+randomBytes(8).toString('hex');
  const owned=j6NativeTarget(run);
  assert.ok(!existsSync(owned.root));
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  for(const [id,expected] of Object.entries(binding.tools))assert.equal(tools[id].sha256,expected.sha256);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  const evidence=[],counts={sql:0,storage:0};
  const charge=cost=>{for(const key of Object.keys(counts))counts[key]+=cost[key]??0;};
  const record=value=>evidence.push(value);
  const source=createJ6AFoundation({run,config,tools,stock,charge,record});
  let verified=false;
  try{
    const foundation=await source.install();
    installJ6ReleaseQualification({run,foundation,charge,record});
    installJ6ShareQualification({run,foundation,charge,record});
    const proof=evidence.at(-1);
    assert.equal(proof.closed,true);
    assert.equal(proof.name,'04-closed-native-share-qualification.sql');
    assert.match(proof.sha256,/^[a-f0-9]{64}$/);
    assert.match(proof.executionSHA,/^[a-f0-9]{64}$/);
    assert.notEqual(proof.sha256,proof.executionSHA);
    verified=true;
  }finally{
    const removed=await source.close(verified);
    assert.equal(removed.verified,true,'J6_C_NATIVE_FOUNDATION_RETIREMENT');
    if(verified)assert.ok(!existsSync(owned.root),'J6_C_NATIVE_FOUNDATION_SURVIVED');
  }
  t.diagnostic(JSON.stringify({run,counts,qualification:evidence.at(-1),cleaned:true}));
});
