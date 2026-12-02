import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {chmodSync,mkdirSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {test} from 'node:test';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {bindJ6NativeImageReader} from '../scripts/j6/native-image-reader.mjs';

test('J6-B local media binding accounts for the exact lease and version on separate listeners',{
  skip:process.platform!=='darwin',
},async t=>{
  const run='j6-b-'+randomBytes(8).toString('hex');
  const root='/private/tmp/ecv-'+run;
  mkdirSync(root,{mode:0o700});
  const uid=randomUUID(),sid=randomUUID(),siteId=randomUUID(),assetId=randomUUID();
  const version=randomUUID(),snapshotId=randomUUID(),referenceId=randomUUID(),objectVersion=randomUUID();
  const hostname='alice.sites.example.test',objectPath=[siteId,assetId,objectVersion+'.png'].join('/');
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const kid='local-fixture';
  const jwk={...publicKey.export({format:'jwk'}),kid};
  const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const input=part({alg:'ES256',kid})+'.'+part({sub:uid,session_id:sid,iss:issuer,aud:'authenticated',
    role:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+60});
  const token=input+'.'+sign('sha256',Buffer.from(input),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
  const counts=[],events=[],leaseRequests=[],objectRequests=[];
  let refuse=false;
  const rest=createServer(async (req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const args=JSON.parse(Buffer.concat(chunks));
    leaseRequests.push({url:req.url,authorized:req.headers.authorization==='Bearer '+token,args});
    res.writeHead(refuse?403:200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(refuse?{code:'42501'}:{traceId:args.trace_id,objectPath,version,expiresAt:Date.now()+4500}));
  });
  const stock=createServer((req,res)=>{
    objectRequests.push({url:req.url,method:req.method,trace:req.headers['sb-request-id'],authorized:req.headers.authorization==='Bearer '+token});
    res.writeHead(200,{'Content-Type':'image/png'});
    res.end('pinned image fixture');
  });
  t.after(()=>{
    stock.closeAllConnections();
    stock.close();
    rest.close();
    rmSync(root,{recursive:true,force:true});
  });
  const socketPath=join(root,'rest.sock');
  rest.listen(socketPath);
  await once(rest,'listening');
  chmodSync(socketPath,0o600);
  stock.listen(0,'127.0.0.1');
  await once(stock,'listening');
  const stockOrigin='http://127.0.0.1:'+stock.address().port;
  let stockChecks=0,stockOwned=true;
  const read=bindJ6NativeImageReader({run,socketPath,stockOrigin,reader:{uid,sid,token},jwk,
    assertStockIdentity(){stockChecks++;return stockOwned;},take:cost=>counts.push(cost),record:event=>events.push(event)});
  const fetchImage=headers=>read(new Request('https://users.j6-verified-file.example.invalid/bytes',{method:'POST',
    headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({hostname,siteId,assetId,version,snapshotId,
      publicationRevision:3,referenceId})}));
  assert.equal((await fetchImage({Cookie:'synthetic'})).status,404);
  assert.equal(leaseRequests.length,0);
  const reply=await fetchImage();
  assert.equal(await reply.text(),'pinned image fixture');
  assert.equal(reply.headers.get('authorization'),null);
  assert.equal(reply.headers.get('cache-control'),'no-store');
  const trace=leaseRequests[0].args.trace_id;
  assert.deepEqual(leaseRequests,[{url:'/rpc/j6_public_image_lease',authorized:true,args:{trace_id:trace,hostname,
    target:siteId,release_id:snapshotId,published_revision:3,reference_id:referenceId,asset_id:assetId,native_version:version}}]);
  assert.deepEqual(objectRequests,[{url:'/object/authenticated/users-site-assets-private/'+objectPath+'?versionId='+version,
    method:'GET',trace,authorized:true}]);
  refuse=true;
  assert.equal((await fetchImage()).status,404);
  assert.equal(stockChecks,1);
  assert.deepEqual(counts,[{rpc:1,mediaLeases:1},{storage:1,nativeReads:1},{rpc:1,mediaLeases:1}]);
  assert.deepEqual(events.map(({kind,status})=>[kind,status]),[['lease',200],['storage',200],['lease',403]]);
  refuse=false;
  stockOwned=false;
  assert.equal((await fetchImage()).status,404);
  assert.equal(objectRequests.length,1);
  assert.deepEqual(counts.at(-1),{rpc:1,mediaLeases:1});
  assert.ok(!JSON.stringify(events).includes(token));
});
