import assert from 'node:assert/strict';
import {lstatSync,realpathSync} from 'node:fs';
import {uuid} from '../../lib/business/protocol.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {j6NativeTarget} from './native-target.mjs';
import {bindJ6PublicImage} from './public-image-binding.mjs';

// The service identity belongs to the local reader only. Its token goes to
// the pinned PostgREST socket and the owned Storage listener, never the Worker.
export function bindJ6NativeImageReader({run,socketPath,stockOrigin,reader,jwk,assertStockIdentity,take,record}){
  assert.match(run,/^j6-b-[a-f0-9]{16}$/,'J6_B_NATIVE_RUN');
  const {root,restSocket}=j6NativeTarget(run);
  const info=lstatSync(root);
  assert.ok(realpathSync(root)===root&&info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700,
    'J6_B_IMAGE_ROOT');
  assert.equal(socketPath,restSocket,'J6_B_NATIVE_IMAGE_SOCKET');
  const socket=assertSocketIdentity(socketPath);
  const claims=verifyGoTrueClaims(reader.token,jwk);
  assert.ok(uuid(reader.uid)&&uuid(reader.sid)&&claims.sub===reader.uid&&claims.session_id===reader.sid&&claims.iss===issuer&&
    claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false,'J6_B_IMAGE_READER');
  assert.ok([assertStockIdentity,take,record].every(value=>typeof value==='function'),'J6_B_IMAGE_ACCOUNTING');
  return bindJ6PublicImage({stockOrigin,
    async issueLease(args){
      assertSocketIdentity(socketPath,socket);
      take({rpc:1,mediaLeases:1});
      const reply=await unixRpc(socketPath,'j6_public_image_lease',args,reader.token,'site_api',undefined,1024);
      await record({kind:'lease',traceId:args.trace_id,siteId:args.target,revision:args.published_revision,
        version:args.native_version,status:reply.status});
      return reply.status===200?reply.body:null;
    },
    async readStock(request){
      assert.equal(new URL(request.url).origin,stockOrigin,'J6_B_STOCK_REQUEST_ORIGIN');
      assert.equal(request.method,'GET','J6_B_STOCK_READ_ONLY');
      assert.notEqual(await assertStockIdentity(),false,'J6_B_STOCK_LISTENER_CHANGED');
      const traceId=request.headers.get('sb-request-id');
      assert.ok(uuid(traceId),'J6_B_STOCK_TRACE');
      const headers=new Headers({'sb-request-id':traceId,Authorization:'Bearer '+reader.token});
      take({storage:1,nativeReads:1});
      const response=await fetch(request.url,{method:'GET',headers,signal:request.signal,redirect:'manual'});
      try{await record({kind:'storage',traceId,status:response.status});}
      catch(error){await response.body?.cancel().catch(()=>{});throw error;}
      return response;
    },
  });
}
