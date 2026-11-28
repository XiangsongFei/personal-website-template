import {isAbsolute} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ASSET_BUCKET} from '../business/asset-protocol.mjs';
import {deny,uuid} from '../business/protocol.mjs';
import {matchingLogEntries} from './local-jsonlog.node.mjs';

const fail=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
const operations={create:'storage.object.upload',verify:'storage.object.get_authenticated',read:'storage.object.get_authenticated'};

// Correlate the pinned upstream request log and a separately read database
// decision. A request log proves routing and the HTTP user, while only the
// database witness can determine its SQL role, authorization, and object version.
export function createStandaloneStorageObserver({logPath,tenant,readDatabaseWitness}){
  if(!isAbsolute(logPath)||!tenant||typeof readDatabaseWitness!=='function')fail();
  return async function observe(context){
    const {requestId,operation,objectKey,nativeVersion,leaseId,signal}=context;
    if(!uuid(requestId)||!uuid(leaseId)||!Object.hasOwn(operations,operation))fail();
    const create=operation==='create';
    const expected=new URL('/object/'+(create?'':'authenticated/')+ASSET_BUCKET+'/'+objectKey,'http://127.0.0.1');
    if(!create){
      if(!uuid(nativeVersion))fail();
      expected.searchParams.set('versionId',nativeVersion);
    }
    const method=create?'POST':'GET';
    const statuses=create?[200,201]:[200];
    let event;
    // Fastify writes onResponse independently of the caller receiving headers.
    for(let i=0;i<20&&!event;i++){
      signal?.throwIfAborted();
      const records=await matchingLogEntries(logPath,requestId,item=>item.sbReqId===requestId&&item.type==='request');
      if(records.length>1)fail();
      event=records[0];
      if(!event)await wait(25,undefined,{signal});
    }
    if(!event||event.tenantId!==tenant||event.operation!==operations[operation]||
      event.req?.method!==method||event.req.url!==expected.pathname+expected.search||
      !statuses.includes(event.res?.statusCode)||event.role!=='authenticated'||
      !uuid(event.owner)||typeof event.reqId!=='string'||!event.reqId)fail();
    const effect=await readDatabaseWitness(context);
    if(!effect||effect.requestId!==requestId||effect.operation!==operation||
      effect.objectKey!==objectKey||effect.bucket!==ASSET_BUCKET||effect.leaseId!==leaseId||
      effect.uid!==event.owner||!uuid(effect.sid)||!uuid(effect.nativeVersion)||
      effect.allowed!==true||effect.role!=='authenticated'||
      (create?effect.committed!==true:effect.nativeVersion!==nativeVersion||effect.noCache!==true))fail();
    return effect;
  };
}
