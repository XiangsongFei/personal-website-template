import {isAbsolute} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ASSET_BUCKET} from '../business/asset-protocol.mjs';
import {deny,uuid} from '../business/protocol.mjs';
import {matchingLogEntries} from './local-jsonlog.node.mjs';

const marker='S49_NATIVE_SCOPE ';
const fail=()=>deny('NATIVE_STORAGE_UNPROVEN',503);
const xid=value=>typeof value==='string'&&/^[1-9][0-9]{0,19}$/.test(value);
const xid32=full=>(BigInt(full)%4_294_967_296n).toString();
const operations=new Set(['create','verify','read']);
const registryRead=`
SELECT obj.version AS version, obj.owner_id AS "ownerUid", obj.xmin::text AS xmin,
       txn.full AS "committedXid"
FROM storage.objects obj
JOIN unnest($3::text[]) AS txn(full) ON obj.xmin::text=(txn.full::numeric % 4294967296)::text
WHERE current_database()='ecv_s49_r01' AND inet_server_addr() IS NULL
  AND session_user='ecv_s49_witness_login' AND current_user=session_user
  AND current_setting('transaction_read_only')='on'
  AND obj.bucket_id=$1 AND obj.name=$2 AND obj.archived_at IS NULL AND NOT obj.is_delete_marker
  AND pg_catalog.pg_xact_status(txn.full::xid8)='committed'
LIMIT 2`;

function policyRecords(entries,context){
  const seen=[];
  for(const entry of entries){
    const row=JSON.parse(entry.message.slice(marker.length));
    if(row.trace!==context.requestId)continue;
    if(entry.error_severity!=='LOG'||entry.user!=='supabase_storage_admin'||entry.dbname!=='ecv_s49_r01'||
      row.sessionUser!==entry.user||row.effectiveRole!=='authenticated'||
      row.action!==context.operation||row.key!==context.objectKey||row.bucket!==ASSET_BUCKET||
      !uuid(row.uid)||!uuid(row.sid)||(seen.length&&(row.uid!==seen[0].uid||row.sid!==seen[0].sid)))fail();
    const create=context.operation==='create';
    if(create ? row.version!==null||!xid(row.xid) : row.version!==context.nativeVersion||!uuid(row.version)||row.xid!==null)fail();
    seen.push(row);
  }
  return seen;
}

// readOnlyQuery uses a separate Unix-socket login and a read-only transaction.
// A policy probe alone can never attest a create. The committed registry xmin
// has to match one of the native SQL decisions made for this exact HTTP trace.
export function createPostgresNativeWitness({logPath,readOnlyQuery}){
  if(!isAbsolute(logPath)||typeof readOnlyQuery!=='function')fail();
  return async function readDatabaseWitness(context){
    const {requestId,operation,objectKey,nativeVersion,leaseId,signal}=context;
    if(!uuid(requestId)||!uuid(leaseId)||!operations.has(operation)||typeof objectKey!=='string'||objectKey.length>128)fail();
    if(operation==='create' ? nativeVersion!==undefined : !uuid(nativeVersion))fail();
    let records=[];
    for(let i=0;i<20&&!records.length;i++){
      signal?.throwIfAborted();
      const logs=await matchingLogEntries(logPath,requestId,entry=>typeof entry.message==='string'&&entry.message.startsWith(marker));
      records=policyRecords(logs,context);
      if(!records.length)await wait(25,undefined,{signal});
    }
    if(!records.length)fail();
    const first=records[0];
    const result={
      requestId,operation,objectKey,leaseId,bucket:ASSET_BUCKET,uid:first.uid,sid:first.sid,
      sessionUser:first.sessionUser,effectiveRole:first.effectiveRole,role:'authenticated',allowed:true,
    };
    if(operation!=='create')return {...result,nativeVersion:first.version,noCache:true};

    const transactions=[...new Set(records.map(row=>row.xid))];
    if(transactions.length>4)fail(); // pinned upstream uses an initial and a final policy probe
    const registry=await readOnlyQuery(registryRead,[ASSET_BUCKET,objectKey,transactions],signal);
    if(!Array.isArray(registry)||registry.length!==1)fail();
    const row=registry[0];
    if(!uuid(row.version)||row.ownerUid!==first.uid||!transactions.includes(row.committedXid)||xid32(row.committedXid)!==row.xmin)fail();
    return {...result,nativeVersion:row.version,committedXid:row.committedXid,committed:true};
  };
}
