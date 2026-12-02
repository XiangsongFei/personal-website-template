import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,mkdtempSync,openSync,closeSync,fsyncSync,writeFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkedFile,nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createNativeSceneMeter} from '../scripts/j5/scene-budget.mjs';
import {j6bBudget} from '../scripts/j6/media-scene-budget.mjs';
import {runJ6CNativeScene} from '../scripts/j6/native-share-scene.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-C preserves real private PDF bytes through public withdrawal and denies after independent revoke',{
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:180_000,
},async t=>{
  const run='j6-c-'+randomBytes(8).toString('hex');
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  for(const [id,expected] of Object.entries(binding.tools))assert.equal(tools[id].sha256,expected.sha256);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const meter=createNativeSceneMeter({...j6bBudget,
    normal:{...j6bBudget.normal,sql:208,keyReads:16,shareCreates:1,shareRevokes:1,shareGrants:1,shareLeases:8},
    reserve:{...j6bBudget.reserve,sql:72,shareCreates:0,shareRevokes:0,shareGrants:0,shareLeases:0}},
  ['worker','auth','binding','rpc','storage','tls'],'J6_C');
  mkdirSync('.runtime/j6-c',{recursive:true,mode:0o700});
  const directory=mkdtempSync(join(realpathSync('.runtime/j6-c'),'scene-development.'));
  const evidence=join(directory,run+'-scene.jsonl');
  const fd=openSync(evidence,'wx',0o600);
  let proof,retired,fault,sequence=0;
  function record(kind,data){
    const row=JSON.stringify({run,sequence:++sequence,kind,data});
    assert.ok(!/"(?:authorization|cookie|password|access_token|refresh_token|ownerTokens|workerToken|token)":/i.test(row)&&
      !/[\w-]{24,}\.[\w-]{25,}\.[\w-]{30,}/.test(row),'J6_C_EVIDENCE_CREDENTIAL');
    writeFileSync(fd,row+'\n');
    fsyncSync(fd);
    if(kind==='joint-proof')proof=data;
    if(kind==='retirement')retired=data;
  }
  try{
    await runJ6CNativeScene({run,tools,stock,candidateBase,
      charge(cost){try{meter.take(cost);}catch(error){fault??=error;throw error;}},freeze:meter.freeze,record});
    assert.ifError(fault);
    assert.ok(proof?.revocationDenied&&proof.rangeDenied&&retired?.removed&&retired?.verified);
  }finally{
    try{record('usage',meter.snapshot());}finally{closeSync(fd);}
  }
  t.diagnostic(JSON.stringify({run,evidence,proof,retired,usage:meter.snapshot()}));
});
