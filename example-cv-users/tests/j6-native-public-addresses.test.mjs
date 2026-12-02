import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,rmSync} from 'node:fs';
import {test} from 'node:test';
import {openJ6NativePublicIngress} from '../scripts/j6/native-public-addresses.mjs';

test('J6 admits only verified test origins and refuses a different HTTP Host on the same TLS connection',
  {skip:process.platform!=='darwin'},async()=>{
    const run='j6-a-'+randomBytes(8).toString('hex');
    const root='/private/tmp/ecv-'+run;
    mkdirSync(root,{mode:0o700});
    const owners=['alice','bob'].map(label=>({siteId:randomUUID(),uid:randomUUID(),hostname:'native-'+label+'.sites.example.test'}));
    const identity='a'.repeat(64),records=[],forwarded=[];
    let spent=0,ingress;
    const input={run,root,identity,owners,take(){spent++;},record:record=>records.push(record),
      dispatch(url){forwarded.push(url);return new Response(new URL(url).hostname);}};
    try{
      await assert.rejects(openJ6NativePublicIngress({...input,
        observe:()=>JSON.stringify({pinned:true,addresses:owners.slice(1)})}),/J6_PUBLIC_ADDRESS_NOT_VERIFIED/);
      assert.deepEqual(records,[]);
      ingress=await openJ6NativePublicIngress({...input,observe:query=>{
        assert.match(query,/BEGIN READ ONLY;/);
        assert.ok(query.includes(run)&&query.includes(identity)&&owners.every(owner=>query.includes(owner.siteId)));
        return JSON.stringify({pinned:true,addresses:owners});
      }});
      const [alice,bob]=owners.map(owner=>owner.hostname);
      const valid=await ingress.read(alice);
      assert.equal(valid.status,200);
      assert.equal(await valid.text(),alice);
      const mismatch=await ingress.read(alice,{headers:{Host:bob}});
      assert.equal(mismatch.status,421);
      assert.equal(await mismatch.text(),'');
      assert.deepEqual(forwarded,['https://'+alice+'/']);
      assert.deepEqual(records,[{host:alice,status:200,forwarded:true},{status:421,forwarded:false}]);
      assert.equal(spent,2);
    }finally{
      try{await ingress?.close();}
      finally{rmSync(root,{recursive:true});}
    }
  });
