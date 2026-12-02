import assert from 'node:assert/strict';
import {join} from 'node:path';
import {createPostgresNativeWitness} from '../../lib/assets/postgres-native-witness.node.mjs';
import {createStandaloneStorageObserver} from '../../lib/assets/standalone-observer.node.mjs';
import {BusinessError,uuid} from '../../lib/business/protocol.mjs';
import {createPdfShareRepository,createShareOwnerAdapter,createShareReaderAdapter,nativeShareReader} from '../../lib/pdf-share/adapter.node.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {openS49DatabaseTransport} from '../s49/local-database.node.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {j6NativeTarget,j6aSourceInputs} from './native-target.mjs';

export function bindJ6NativeShareTransport({run,socketPath,stock,owner,reader,jwk,publishableKey,postgresLog,take,record}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/,'J6_C_NATIVE_SHARE_RUN');
  const target=j6NativeTarget(run),input=j6aSourceInputs(run);
  assert.equal(socketPath,target.restSocket);
  const socket=assertSocketIdentity(socketPath);
  assert.equal(stock.origin,'http://127.0.0.1:'+target.storagePort);
  assert.equal(owner.uid,input.accounts.alice.uid);
  assert.equal(reader.uid,input.accounts['pdf-reader'].uid);
  assert.ok(uuid(owner.siteId)&&owner.sid!==reader.sid);
  for(const {uid,sid,token} of [owner,reader]){
    const claims=verifyGoTrueClaims(token,jwk);
    assert.ok(uuid(sid)&&claims.sub===uid&&claims.session_id===sid&&claims.iss===issuer&&claims.aud==='authenticated'&&
      claims.is_anonymous===false&&claims.role==='authenticated','J6_C_NATIVE_SHARE_PRINCIPAL');
  }
  assert.match(postgresLog,/^log\/postgresql-[0-9_-]+[.]json$/);
  const credential={uid:reader.uid,sid:reader.sid,withCredential:callback=>callback(reader.token)};
  const db=openS49DatabaseTransport({socketDirectory:target.socket,port:target.postgresSocketPort,
    storageSource:join(target.root,'stock-storage'),share:true,j6FileRun:run,admitObservation:()=>take({sql:1})});
  const resolveShare=createPdfShareRepository({query:db.queryAsShareReader});
  const observe=createStandaloneStorageObserver({tenant:run,logPath:join(target.root,'storage-media-read.log'),
    readDatabaseWitness:createPostgresNativeWitness({logPath:join(target.data,postgresLog),readOnlyQuery:db.readOnlyQuery})});
  const readPinned=nativeShareReader({storageOrigin:stock.origin,publishableKey,observe,credential,
    async fetcher(url,options){
      const request=new URL(url);
      assert.equal(request.origin,stock.origin);
      assert.equal(options.method,'GET');
      assert.equal(options.redirect,'error');
      assert.match(request.pathname,/^\/object\/authenticated\/users-site-assets-private\/[a-f0-9-]+\/[a-f0-9-]+\/[a-f0-9-]+[.]pdf$/);
      const nativeVersion=request.searchParams.get('versionId');
      assert.ok(uuid(nativeVersion));
      stock.assertListener();
      take({storage:1,nativeReads:1});
      const response=await fetch(request,options);
      try{record('share-stock',{status:response.status,nativeVersion,trace:new Headers(options.headers).get('sb-request-id')});}
      catch(error){await response.body?.cancel().catch(()=>{});throw error;}
      return response;
    }});
  return {
    close:db.close,
    owner:createShareOwnerAdapter({async callOwnerRpc(name,args,token,signal){
      take({binding:1});
      assert.equal(name,'s411_share_owner');
      if(token!==owner.token)throw new BusinessError('BUSINESS_DENIED');
      const key=args.command_raw?JSON.parse(args.command_raw).key:null;
      const write=args.view_key==='submit'||args.view_key==='settle';
      if(key!==null)assert.ok(uuid(key));
      if(write)record('share-original',{key,state:'dispatching'});
      assertSocketIdentity(socketPath,socket);
      take({rpc:1,...(args.view_key==='receipt'?{keyReads:1}:{})});
      const reply=await unixRpc(socketPath,'j6_share_owner',{target:owner.siteId,...args},token,'site_api',signal,65_536);
      if(write){
        const state=reply.status===200?'acknowledged':reply.status>=500?'UNKNOWN':'rejected';
        record('share-original',{key,state,status:reply.status});
      }
      if(reply.status!==200)throw new BusinessError('SHARE_UNAVAILABLE',reply.status);
      return reply.body;
    }}),
    reader:createShareReaderAdapter({readPinned,
      resolve(digest,trace,signal){
        take({binding:1,...(trace?{shareLeases:1}:{})});
        return resolveShare(digest,trace,signal);
      }}),
  };
}
