import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {createPrivateAssetAdapter} from '../lib/assets/adapter.node.mjs';
import {createS49Budget} from '../scripts/s49/budget.mjs';
import {createWriteJournal} from '../scripts/s49/write-journal.mjs';
import {BusinessError} from '../lib/business/protocol.mjs';

const actor={siteId:randomUUID(),uid:randomUUID(),sid:randomUUID(),grantId:randomUUID()};
const command=(assetId=null)=>({requestId:randomUUID(),slot:'avatar',assetId,expectedRevision:1});

test('reconciles a lost reference receipt under its original actor and stops further writes',async()=>{
  const first=command(randomUUID()), target=command(), later=command();
  const audit=new Map(), sql=[], reads=[];
  const budget=createS49Budget();
  const journal=createWriteJournal({origin:'https://localhost:1',budget,
    saveEvidence:(name,value)=>audit.set(name,structuredClone(value)),
    readOnly:query=>{sql.push(query);return JSON.stringify({assetId:null,revision:2});},
    readHttp:async(origin,path,{headers})=>{
      reads.push({origin,path,headers});
      return {status:200,body:Buffer.from(JSON.stringify({requestId:target.requestId,state:'ready',revision:2}))};
    },
  });
  journal.setCredentials(subject=>{assert.deepEqual(subject,actor);return {'x-workspace-draft-scope':'local-proof'};});
  let effects=0;
  const adapter=createPrivateAssetAdapter({authority:async()=>actor,observeWrite:journal.observeWrite,
    repository:{
      async reference(_actor,input,digest){
        const record=audit.get('writeIntents').at(-1);
        assert.equal(record.state,'in-flight');
        assert.deepEqual(record.actor,actor);
        assert.equal(record.intent.requestId,input.requestId);
        assert.equal(record.intent.fingerprint,digest);
        effects++;
        if(input.requestId===target.requestId)throw Error('receipt lost after commit');
        return {requestId:input.requestId,state:'ready',assetId:input.assetId,revision:1};
      },
    },
  });
  const post=input=>adapter(new Request('https://users.assets.example.invalid/api/files/reference',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),
  }));
  assert.equal((await post(first)).status,200);
  journal.beginCase();
  assert.equal((await post(target)).status,503);
  assert.equal((await post(later)).status,503);
  assert.equal(effects,2);
  assert.deepEqual(audit.get('writeIntents').map(row=>row.state),['ready','unknown']);
  budget.reconcile();
  const reconciled=await journal.reconcile(Error('browser timed out'));
  assert.equal(reconciled.state,'COMMITTED_ORIGINAL_KEY');
  assert.equal(reconciled.operation,'reference');
  assert.equal(reconciled.request,target.requestId);
  assert.equal(reads[0].path,'/api/files/operations/'+target.requestId);
  assert.equal(sql.length,1);
  for(const scope of Object.values(actor))assert.ok(sql[0].includes(scope));
  assert.ok(!sql[0].includes(first.requestId));
  assert.match(sql[0],/s49_file_audit/);
});

test('a known rejected reference leaves no unresolved operation or original-key query',async()=>{
  const journal=createWriteJournal({budget:createS49Budget(),saveEvidence:()=>{},
    readOnly:()=>assert.fail('Unexpected SQL'),readHttp:()=>assert.fail('Unexpected HTTP')});
  const adapter=createPrivateAssetAdapter({authority:async()=>actor,observeWrite:journal.observeWrite,
    repository:{reference:async()=>{throw new BusinessError('ASSET_CONFLICT',409);}}});
  const reply=await adapter(new Request('https://users.assets.example.invalid/api/files/reference',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command()),
  }));
  assert.equal(reply.status,409);
  assert.equal((await journal.reconcile(Error('known rejected reference'))).state,'NO_EFFECT_DISPATCH');
});

test('a ready HTTP reply alone cannot confirm a prepared upload without native object evidence',async()=>{
  const requestId=randomUUID(), assetId=randomUUID();
  const budget=createS49Budget();
  const journal=createWriteJournal({origin:'https://localhost:1',budget,saveEvidence:()=>{},readOnly:()=> 'null',
    readHttp:async()=>({status:200,body:Buffer.from(JSON.stringify({requestId,assetId,state:'ready'}))}),
  });
  journal.setCredentials(()=> ({}));
  journal.observeWrite({operation:'upload',actor,intent:{requestId,digest:'a'.repeat(64),fingerprint:'b'.repeat(64),size:12}})('pending');
  budget.reconcile();
  const result=await journal.reconcile(Error('upload unresolved'));
  assert.equal(result.request,requestId);
  assert.equal(result.state,'UNKNOWN');
  assert.equal(result.http,200);
  assert.equal(result.httpReceiptState,'ready');
  assert.equal(result.database,null);
});

test('reconciles a sealed upload only when the separate content and proof digests both match',async()=>{
  const requestId=randomUUID(), assetId=randomUUID(), nativeVersion=randomUUID(), permitId=randomUUID();
  const createTrace=randomUUID(),verifyTrace=randomUUID(),verifyLeaseId=randomUUID(),committedXid='1012';
  const digest='a'.repeat(64),size=392;
  const sealProofHash=createHash('sha256').update(JSON.stringify([
    's49-native-v1',permitId,requestId,createTrace,committedXid,verifyTrace,verifyLeaseId,nativeVersion,size,digest,
  ])).digest('hex');
  const expected={
    assetId,nativeVersion,permitId,createTrace,verifyTrace,verifyLeaseId,committedXid,sha256:digest,sealProofHash,
  };
  assert.notEqual(digest,sealProofHash);

  async function run(database){
    const budget=createS49Budget();
    const journal=createWriteJournal({origin:'https://localhost:1',budget,saveEvidence:()=>{},
      readOnly(sql){
        assert.match(sql,/ready\.upload_request_id/);
        assert.match(sql,/pg_xact_status\(cmd\.effect_xid\)='committed'/);
        assert.doesNotMatch(sql,/ready\.verifier_sha256\s*=\s*f\.sha256/);
        return JSON.stringify(database);
      },
      readHttp:async()=>({status:200,body:Buffer.from(JSON.stringify({requestId,assetId,state:'ready'}))}),
    });
    journal.setCredentials(()=>({}));
    journal.observeWrite({operation:'upload',actor,intent:{requestId,digest,size,fingerprint:'b'.repeat(64)}})('unknown');
    budget.reconcile();
    return (await journal.reconcile(Error('lost upload response'))).state;
  }
  assert.equal(await run(expected),'COMMITTED_ORIGINAL_KEY');
  assert.equal(await run({...expected,sealProofHash:digest}),'UNKNOWN');
  assert.equal(await run({...expected,sha256:'c'.repeat(64)}),'UNKNOWN');
  assert.equal(await run({...expected,verifyTrace:randomUUID()}),'UNKNOWN');
});
