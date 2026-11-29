import {isAbsolute} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ASSET_BUCKET} from '../business/asset-protocol.mjs';
import {deny,uuid} from '../business/protocol.mjs';
import {matchingLogEntries} from './local-jsonlog.node.mjs';

const callerMarker='S49_NATIVE_SCOPE ';
const registryMarker='S49_NATIVE_REGISTRY ';
export const nativeStorageRegistryRole='ecv_s49_storage_service';

const fail=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
const xid=value=>typeof value==='string'&&/^[1-9][0-9]{0,19}$/.test(value);
const xid32=full=>(BigInt(full)%4_294_967_296n).toString();
const operations=new Set(['create','verify','read']);
const registryRead=`
SELECT obj.version AS version, obj.owner_id AS "ownerUid", obj.xmin::text AS xmin
FROM storage.objects obj
WHERE current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
  AND session_user='ecv_s49_witness_login' AND current_user=session_user
  AND current_setting('transaction_read_only')='on'
  AND obj.bucket_id=$1 AND obj.name=$2 AND obj.version=$3 AND obj.archived_at IS NULL AND NOT obj.is_delete_marker
  AND obj.xmin::text=($4::numeric % 4294967296)::text
  AND pg_catalog.pg_xact_status($4::text::xid8)='committed'
LIMIT 2`;

function nativeMarker(message){
  if(typeof message!=='string')return;
  if(message.startsWith(callerMarker))return callerMarker;
  if(message.startsWith(registryMarker))return registryMarker;
}

function nativeRecords(entries,context){
  const callers=[];
  let registry;
  for(const entry of entries){
    const kind=nativeMarker(entry.message);
    const row=JSON.parse(entry.message.slice(kind.length));
    if(row.trace!==context.requestId)continue;
    if(entry.error_severity!=='LOG'||entry.user!=='supabase_storage_admin'||entry.dbname!=='ecv_s49_r02'||
      row.sessionUser!==entry.user||row.key!==context.objectKey||row.bucket!==ASSET_BUCKET||!uuid(row.uid))fail();

    const create=context.operation==='create';
    if(kind===registryMarker){
      if(!create||registry||row.effectiveRole!==nativeStorageRegistryRole||!uuid(row.version)||!xid(row.xid))fail();
      registry=row;
      continue;
    }

    if(row.effectiveRole!=='authenticated'||row.action!==context.operation||!uuid(row.sid)||
      (callers.length&&(row.uid!==callers[0].uid||row.sid!==callers[0].sid)))fail();
    if(create ? row.version!==null||!xid(row.xid) : row.version!==context.nativeVersion||row.xid!==null)fail();
    callers.push(row);
  }
  if(callers.length>4)fail();
  return {callers,registry};
}

// The first caller probe can reach disk before the final probe and registry
// decision. Wait for the matching pair before spending a SQL observation.
export function createPostgresNativeWitness({logPath,readOnlyQuery}){
  if(!isAbsolute(logPath)||typeof readOnlyQuery!=='function')fail();
  return async function readDatabaseWitness(context){
    const {requestId,operation,objectKey,nativeVersion,leaseId,signal}=context;
    if(!uuid(requestId)||!uuid(leaseId)||!operations.has(operation)||typeof objectKey!=='string'||objectKey.length>128)fail();
    const create=operation==='create';
    if(create ? nativeVersion!==undefined : !uuid(nativeVersion))fail();
    let caller,registry;
    for(let i=0;i<20&&!caller;i++){
      signal?.throwIfAborted();
      const logs=await matchingLogEntries(logPath,requestId,entry=>Boolean(nativeMarker(entry.message)));
      const records=nativeRecords(logs,context);
      registry=records.registry;
      caller=create?records.callers.find(row=>row.xid===registry?.xid):records.callers[0];
      if(!caller)await wait(25,undefined,{signal});
    }
    if(!caller)fail();
    const result={
      requestId,operation,objectKey,leaseId,bucket:ASSET_BUCKET,uid:caller.uid,sid:caller.sid,
      sessionUser:caller.sessionUser,effectiveRole:caller.effectiveRole,role:'authenticated',allowed:true,
    };
    if(!create)return {...result,nativeVersion:caller.version,noCache:true};
    if(registry.uid!==caller.uid)fail();

    const rows=await readOnlyQuery(registryRead,[ASSET_BUCKET,objectKey,registry.version,registry.xid],signal);
    if(!Array.isArray(rows)||rows.length!==1)fail();
    const [row]=rows;
    if(row.version!==registry.version||row.ownerUid!==caller.uid||xid32(registry.xid)!==row.xmin)fail();
    return {...result,nativeVersion:row.version,registryRole:registry.effectiveRole,committedXid:registry.xid,committed:true};
  };
}
