import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,relative} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createNativeAssetStorage} from '../../lib/assets/native-storage.node.mjs';
import {createStandaloneStorageObserver} from '../../lib/assets/standalone-observer.node.mjs';
import {matchingLogEntries} from '../../lib/assets/local-jsonlog.node.mjs';
import {filesPath,parseCatalog} from '../../lib/assets/contract.ts';
import {ASSET_BUCKET} from '../../lib/business/asset-protocol.mjs';
import {accountContext,createIdentityAdapter,withCredential} from '../../lib/business/identity.mjs';
import {BusinessError,deny,uuid} from '../../lib/business/protocol.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';

const httpOrigin='https://users.assets.example.invalid';
const nativeRole={sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
const marker='J4_RESTORED_NATIVE_READ ';
const ticketHeader='x-ecv-restore-ticket';
const closed=()=>deny('ASSET_NOT_AVAILABLE',404);
const unavailable=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
const noStore={'Cache-Control':'private, no-store'};
const nativeRoute=/^\/api\/files\/([0-9a-f-]+)\/content$/;
const bearer=/^Bearer ([\w-]+[.][\w-]+[.][\w-]+)$/;

function privateTarget(path,directory){
  const info=lstatSync(path);
  return (directory?info.isDirectory():info.isFile())&&info.uid===process.getuid()&&
    !(info.mode&0o077)&&realpathSync(path)===path;
}

export function j4RestoreAssetRoot(run){
  assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_RESTORE_SERVICE_RUN');
  // Formal J4 runs on macOS; the synthetic HTTP fixture also runs in Linux CI.
  const parent=process.platform==='darwin'?'/private/tmp':realpathSync(tmpdir());
  return join(parent,'ecv-'+run+'-restore');
}

// The window is precomputed from two catalog observations and the restored
// file inventory. This service checks a live account again at the Worker
// boundary. Stock Storage independently checks the restored RLS policy.
export function createJ4RestoreAssetService({binding,window,auth,publishableKey,storageLog,postgresLog,
  take,assertListener,sendStorage=fetch,record=()=>{},now=Date.now}){
  const run=binding.run;
  assert.equal(binding.profile,'J4','J4_RESTORE_SERVICE_PROFILE');
  const root=j4RestoreAssetRoot(run);
  assert.equal(binding.targets.restore.root,root,'J4_RESTORE_SERVICE_ROOT');
  const port=binding.targets.restore.ports.storage;
  assert.equal(port,19443,'J4_RESTORE_SERVICE_PORT');
  assert.equal(storageLog,join(root,'storage.log'),'J4_RESTORE_SERVICE_HTTP_LOG');
  assert.ok(isAbsolute(postgresLog)&&/^postgresql-[0-9_-]+[.]json$/.test(relative(join(root,'pg/log'),postgresLog)),
    'J4_RESTORE_SERVICE_SQL_LOG');
  assert.ok(privateTarget(root,true)&&privateTarget(storageLog,false)&&privateTarget(postgresLog,false),
    'J4_RESTORE_SERVICE_PRIVATE_LOGS');
  assert.match(window.witness,/^[0-9a-f]{64}$/,'J4_RESTORE_SERVICE_WITNESS');
  assert.ok(Number.isSafeInteger(window.expiresAt)&&window.expiresAt>now()/1000,'J4_RESTORE_SERVICE_TIME');

  const storageOrigin='http://127.0.0.1:'+port;
  const identity=createIdentityAdapter({issuer,auth,clock:()=>Math.floor(now()/1000)});
  const catalogSocket=join(root,'rest.sock');
  const socketIdentity=assertSocketIdentity(catalogSocket);
  const principals=new Map(window.owners.map(owner=>[owner.uid,owner]));
  assert.equal(principals.size,2,'J4_RESTORE_SERVICE_OWNERS');
  const byAsset=new Map(window.tickets.map(ticket=>[ticket.file.assetId,ticket]));
  assert.equal(byAsset.size,window.tickets.length,'J4_RESTORE_SERVICE_ASSET_KEYS');
  const traces=new Map();
  const lifetime=new AbortController();
  let catalogs=0;

  async function readDatabaseWitness(context){
    const {requestId,operation,objectKey,nativeVersion,leaseId,signal}=context;
    const ticket=traces.get(requestId);
    if(!ticket||operation!=='read'||objectKey!==ticket.objectKey||nativeVersion!==ticket.file.nativeVersion||
      leaseId!==ticket.ticketId)unavailable();
    let records=[];
    for(let i=0;i<20&&!records.length;i++){
      signal?.throwIfAborted();
      records=await matchingLogEntries(postgresLog,requestId,entry=>entry.message?.startsWith(marker));
      if(!records.length)await wait(25,undefined,{signal});
    }
    if(!records.length||records.length>4)unavailable();
    for(const entry of records){
      const log=JSON.parse(entry.message.slice(marker.length));
      if(entry.error_severity!=='LOG'||entry.user!==nativeRole.sessionUser||entry.dbname!=='ecv_s49_r02'||
        log.trace!==requestId||log.scope!==window.witness||log.bucket!==ASSET_BUCKET||log.key!==objectKey||
        log.version!==nativeVersion||log.registry!==ticket.registry||log.uid!==ticket.owner.uid||log.sid!==ticket.owner.sid||
        log.sessionUser!==entry.user||log.effectiveRole!==nativeRole.effectiveRole)unavailable();
    }
    return {requestId,operation,objectKey,nativeVersion,leaseId,bucket:ASSET_BUCKET,
      uid:ticket.owner.uid,sid:ticket.owner.sid,role:'authenticated',allowed:true,noCache:true,...nativeRole};
  }

  const nativeObserver=createStandaloneStorageObserver({logPath:storageLog,tenant:run,readDatabaseWitness});
  const transport=createNativeAssetStorage({
    deployment:'standalone-loopback',storageOrigin,publishableKey,
    nativeRoles:{create:nativeRole,verify:nativeRole,read:nativeRole},
    proof:unavailable,
    observe:nativeObserver,
    lease({actor,asset,operation,objectKey,nativeVersion,traceId}){
      const ticket=traces.get(traceId);
      if(!ticket||operation!=='read'||objectKey!==ticket.objectKey||nativeVersion!==ticket.file.nativeVersion||
        asset.id!==ticket.file.assetId||actor.siteId!==ticket.file.siteId||
        actor.uid!==ticket.owner.uid||actor.sid!==ticket.owner.sid)unavailable();
      return {id:ticket.ticketId,traceId,objectKey,uid:actor.uid,sid:actor.sid,role:'authenticated',
        withCredential:callback=>withCredential(actor.handle,callback)};
    },
    async fetcher(target,options){
      const url=new URL(target);
      const headers=new Headers(options.headers);
      const trace=headers.get('sb-request-id');
      const ticket=traces.get(trace);
      if(lifetime.signal.aborted||now()/1000>=window.expiresAt||!ticket||url.origin!==storageOrigin||
        url.pathname+url.search!==ticket.path||options.method!=='GET'||options.body!==undefined||
        options.redirect!=='error'||headers.has(ticketHeader))unavailable();
      headers.set(ticketHeader,ticket.ticketId);
      await assertListener();
      take({storage:1,nativeReads:1});
      const timeout=AbortSignal.timeout(5000);
      const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout;
      return sendStorage(target,{...options,headers,signal});
    },
  });

  async function readCatalog(owner,handle,signal){
    catalogs++;
    try{
      assertSocketIdentity(catalogSocket,socketIdentity);
      take({rpc:1});
      const reply=await withCredential(handle,token=>unixRpc(catalogSocket,'j4_restored_catalog',{},token,'site_api',signal));
      signal.throwIfAborted();
      if([401,403].includes(reply.status))deny();
      if(reply.status!==200)unavailable();
      const {authority,catalog:raw}=reply.body??{};
      const catalog=parseCatalog(raw);
      if(!catalog||catalog.siteId!==owner.siteId||catalog.capabilities.png||catalog.capabilities.pdf||
        catalog.capabilities.reference!==false||['uid','sid','siteId','grantId'].some(key=>authority?.[key]!==owner[key]))unavailable();
      const bound=window.tickets.filter(ticket=>ticket.file.siteId===owner.siteId);
      if(catalog.files.length!==bound.length||catalog.files.some(row=>{
        const file=byAsset.get(row.id)?.file;
        return !file||file.siteId!==owner.siteId||row.kind!==file.kind||row.state!=='ready'||
          row.sha256!==file.sha256||row.size!==file.size;
      }))unavailable();
      return Response.json(catalog,{headers:noStore});
    }finally{catalogs--;}
  }

  async function handle(request){
    try{
      take({binding:1});
      const url=new URL(request.url);
      const id=url.pathname.match(nativeRoute)?.[1];
      const list=url.pathname===filesPath;
      if(url.origin!==httpOrigin||url.search||request.method!=='GET'||!list&&!uuid(id)||request.headers.has('cookie'))closed();
      if(lifetime.signal.aborted||now()/1000>=window.expiresAt)closed();
      const token=request.headers.get('authorization')?.match(bearer)?.[1];
      if(!token)deny('IDENTITY_REQUIRED',401);
      const handle=await identity.verifyAccount(token);
      const {uid,session_id:sid}=accountContext(handle);
      const owner=principals.get(uid);
      if(owner?.sid!==sid)closed();
      const signal=AbortSignal.any([request.signal,lifetime.signal]);
      signal.throwIfAborted();
      if(list)return await readCatalog(owner,handle,signal);
      const ticket=byAsset.get(id);
      if(!ticket||ticket.owner.uid!==uid||ticket.owner.sid!==sid)closed();
      const requestId=randomUUID();
      const {file}=ticket;
      traces.set(requestId,ticket);
      try{
        const actor={uid,sid,siteId:ticket.owner.siteId,handle};
        const bytes=await transport.readReady(actor,{...file,id,readTraceId:requestId},signal);
        signal.throwIfAborted();
        record({requestId,siteId:file.siteId,assetId:id,nativeVersion:file.nativeVersion,size:file.size,
          sha256:file.sha256,contentType:file.mime,status:200,...nativeRole});
        return new Response(bytes,{headers:{...noStore,'Content-Type':file.mime,'X-Asset-SHA256':file.sha256}});
      }finally{traces.delete(requestId);}
    }catch(error){
      const status=error instanceof BusinessError?error.status:503;
      return Response.json({code:error instanceof BusinessError?error.code:'ASSET_UNAVAILABLE'},{status,headers:noStore});
    }
  }

  return {handle,close(){lifetime.abort();},pending:()=>traces.size+catalogs};
}
