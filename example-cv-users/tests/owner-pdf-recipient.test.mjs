import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {recipientPdfPath,verifiedShareReaderOrigin} from '../lib/pdf-share/contract.ts';
import {createOwnerPdfRecipientRepository,handleOwnerPdfRecipient,startOwnerPdfRecipientService}
  from '../lib/pdf-share/owner-pdf-recipient.node.mjs';

const hostname=new URL(verifiedShareReaderOrigin).host;
const pin=Array(32).fill('AB').join(':');
const digest='a'.repeat(64);
const pdf=Buffer.from('%PDF-1.4\nfixture\n%%EOF\n');
const state={state:'ready',shareId:randomUUID(),siteId:randomUUID(),assetId:randomUUID(),objectVersion:randomUUID(),
  nativeVersion:randomUUID(),name:'Résumé.pdf',kind:'pdf-en',size:pdf.length,sha256:createHash('sha256').update(pdf).digest('hex'),
  expiresAt:'2030-01-01T00:01:00Z'};
const context={peerFingerprint:pin,trustedFingerprint:pin,signal:new AbortController().signal,clock:()=>Date.parse('2030-01-01T00:00:00Z')};
const request=({method='GET',url=recipientPdfPath,token=digest,headers=[],body=[]}={})=>Object.assign(Readable.from(body),{
  method,url,complete:true,rawHeaders:['Host',hostname,'x-share-digest',token,'Cache-Control','no-store',...headers],
});

test('only the pinned peer can submit a digest, and HEAD only reads metadata',async()=>{
  const calls=[];
  const resolve=createOwnerPdfRecipientRepository({queryReadOnly(statement,args,signal){
    calls.push({statement,args,signal});
    return [{share:state}];
  }});
  const blocked=()=>assert.fail('Storage called');
  for(const req of [request({method:'POST'}),request({url:recipientPdfPath+'?token=x'}),request({token:'raw-token'}),
    request({headers:['Cookie','unsafe=test']}),request({headers:['Authorization','Bearer unexpected']}),
    request({headers:['x-share-digest',digest]}),request({body:[Buffer.from('payload')]}),
  ]){
    assert.equal((await handleOwnerPdfRecipient(req,{...context,resolve,readPinned:blocked})).status,404);
  }
  assert.equal((await handleOwnerPdfRecipient(request(),{...context,peerFingerprint:undefined,resolve,readPinned:blocked})).status,404);
  assert.deepEqual(calls,[]);
  const metadata=await handleOwnerPdfRecipient(request({method:'HEAD'}),{...context,resolve,readPinned:blocked});
  assert.equal(metadata.status,200);
  assert.equal(metadata.body,undefined);
  assert.equal(metadata.headers['x-pdf-name'],encodeURIComponent(state.name));
  assert.equal(metadata.headers['x-asset-sha256'],state.sha256);
  assert.deepEqual(calls,[{statement:'SELECT site_api.read_owner_pdf_recipient($1::text) AS share',args:[digest],signal:context.signal}]);
});

test('GET delivers the pinned PDF only while the same share and version remain live',async()=>{
  const operations=[];
  const resolve=()=>{operations.push('lookup');return state;};
  const readPinned=selected=>{
    operations.push('Storage');
    assert.equal(selected.objectKey,[state.siteId,state.assetId,state.objectVersion+'.pdf'].join('/'));
    assert.equal(selected.nativeVersion,state.nativeVersion);
    return pdf;
  };
  const ready=await handleOwnerPdfRecipient(request(),{...context,resolve,readPinned});
  assert.equal(ready.status,200);
  assert.deepEqual(Buffer.from(ready.body),pdf);
  assert.deepEqual(operations,['lookup','Storage','lookup']);

  for(const [second,expected] of [[{state:'ended'},410],[null,404],[{...state,objectVersion:randomUUID()},404]]){
    let calls=0;
    const response=await handleOwnerPdfRecipient(request(),{...context,
      resolve:()=>calls++===0?state:second,readPinned});
    assert.equal(response.status,expected);
    assert.equal(response.body,undefined);
  }
  const expired=await handleOwnerPdfRecipient(request({method:'HEAD'}),{...context,
    clock:()=>Date.parse(state.expiresAt),resolve,readPinned:()=>assert.fail('Storage called after expiry')});
  assert.equal(expired.status,410);
  await assert.rejects(startOwnerPdfRecipientService(),/PDF_RECIPIENT_NOT_CONFIGURED/);
});
