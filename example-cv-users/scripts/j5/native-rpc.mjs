import assert from 'node:assert/strict';
import {lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {issuer,literal} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';

const origin='https://users.appearance.example.invalid';
const j5Run=/^j5-[a-f0-9]{16}$/;
const denied=(status=403,code='42501')=>Response.json({code},{status});
const resources=Object.freeze({
  j5_owner_appearance:{reads:['read'],write:'save',relation:'j5_appearance_revisions',digest:'request_digest',max:4096},
  j5_owner_method_pairs:{reads:['read'],write:'save',relation:'j5_method_pair_revisions',digest:'request_digest',max:390_000},
  j5_owner_site_version:{reads:['current','list','version'],write:'create',relation:'j5_site_versions',digest:'request_digest',max:2_000_000},
  j5_owner_private_restore:{reads:[],write:'restore',relation:'j5_restore_receipts',digest:'request_sha',max:2_000_000},
});
export const j5NativeSignatures=Object.freeze(Object.keys(resources).map(name=>'site_api.'+name+'(uuid,text,jsonb)'));

export function j5NativeTarget(run){
  assert.match(run,j5Run,'J5_NATIVE_RUN');
  const root='/private/tmp/ecv-'+run;
  return {root,database:'ecv_s49_r02',data:join(root,'pg'),socket:join(root,'pgsock'),restSocket:join(root,'rest.sock'),
    postgresSocketPort:55475,postgresTcpListen:false};
}

function sortedJson(value){
  if(Array.isArray(value))return '['+value.map(sortedJson).join(',')+']';
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+sortedJson(value[key])).join(',')+'}';
}

function originalKey(native,actor,command){
  return {native,siteId:actor.siteId,uid:actor.uid,sid:actor.sid,requestId:command.requestId,wireSHA256:sha256(sortedJson(command))};
}

// Independent observation uses PostgreSQL's own JSONB digest definition and
// never runs the business command again. No matching row leaves the outcome unknown.
export function j5OriginalObservation({run,identity},original,command){
  const target=j5NativeTarget(run);
  assert.match(identity,/^[a-f0-9]{64}$/,'J5_NATIVE_CATALOG_IDENTITY');
  assert.ok(Object.hasOwn(resources,original.native)&&['siteId','uid','sid','requestId'].every(key=>uuid(original[key])),
    'J5_NATIVE_ORIGINAL_SCOPE');
  assert.equal(command.requestId,original.requestId,'J5_NATIVE_ORIGINAL_REQUEST');
  assert.equal(sha256(sortedJson(command)),original.wireSHA256,'J5_NATIVE_ORIGINAL_DIGEST');
  const {relation,digest}=resources[original.native];
  const payload=literal(JSON.stringify(command))+'::jsonb';
  const nativePayload=original.native==='j5_owner_site_version'?
    `(${payload}||jsonb_build_object('name',btrim((${payload})->>'name')))`:payload;
  return `BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
DO $target$ BEGIN
  IF current_database()<>'ecv_s49_r02' OR session_user<>'supabase_admin' OR current_user<>session_user
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
    OR current_setting('port') IS DISTINCT FROM ${literal(String(target.postgresSocketPort))}
    OR current_setting('data_directory') IS DISTINCT FROM ${literal(target.data)}
    OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(target.socket)}
    OR (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
       (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system())
        IS DISTINCT FROM ${literal(identity)}
  THEN RAISE EXCEPTION 'J5_NATIVE_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
END $target$;
SELECT EXISTS(SELECT FROM site_private.${relation} r
  WHERE (r.site_id,r.actor_uid,r.actor_sid,r.request_id)=(${['siteId','uid','sid','requestId'].map(key=>literal(original[key])+'::uuid').join(',')})
  AND r.${digest}=encode(extensions.digest(convert_to((${nativePayload})::text,'UTF8'),'sha256'),'hex'));
ROLLBACK;`;
}

// The approved runner supplies only its disposable Owner credentials and its
// owned PostgREST socket. This module creates no listeners or SQL privileges.
export function bindJ5NativeRpc({run,identity,socketPath,owners,jwk,charge,record,observe}){
  const {root,restSocket}=j5NativeTarget(run);
  assert.match(identity,/^[a-f0-9]{64}$/,'J5_NATIVE_CATALOG_IDENTITY');
  assert.equal(socketPath,restSocket,'J5_NATIVE_SOCKET_PATH');
  assert.ok(realpathSync(root)===root&&(lstatSync(root).mode&0o777)===0o700&&lstatSync(root).uid===process.getuid(),
    'J5_NATIVE_ROOT');
  const socket=assertSocketIdentity(socketPath);
  assert.ok([charge,record,observe].every(fn=>typeof fn==='function'),'J5_NATIVE_ACCOUNTING');
  assert.ok(Array.isArray(owners)&&owners.length===2,'J5_NATIVE_OWNERS');
  const members=new Map();
  for(const {uid,sid,siteId,token} of owners){
    const claims=verifyGoTrueClaims(token,jwk);
    assert.ok([uid,sid,siteId].every(uuid)&&claims.sub===uid&&claims.session_id===sid&&claims.iss===issuer&&
      claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false,'J5_NATIVE_OWNER_CLAIMS');
    members.set(token,{uid,sid,siteId});
  }
  for(const field of ['uid','sid','siteId'])assert.equal(new Set([...members.values()].map(member=>member[field])).size,2,
    'J5_NATIVE_SEPARATE_OWNERS');
  const originals=new Map();
  const uncertain=new Map();
  const onWire=new Set();
  const spent=new Set();
  const confirming=new Map();
  let frozen=false;
  function ensureSocket(){
    try{assertSocketIdentity(socketPath,socket);}
    catch(error){frozen=true;throw error;}
  }

  async function fetch(request){
    charge({binding:1});
    const url=new URL(request.url);
    const native=url.pathname.slice('/rpc/'.length);
    if(request.method!=='POST'||url.origin!==origin||url.pathname!=='/rpc/'+native||
      url.search||url.hash||url.username||url.password||!Object.hasOwn(resources,native)||request.headers.has('cookie')||
      request.headers.get('content-type')!=='application/json')return denied();
    const token=/^Bearer ([\w.-]+)$/.exec(request.headers.get('authorization')??'')?.[1];
    const actor=members.get(token);
    if(!actor)return denied();
    const {reads,write,max}=resources[native];
    const bytes=await request.text();
    if(Buffer.byteLength(bytes)>(native==='j5_owner_method_pairs'?390_512:4608))return denied(400,'22023');
    let args;
    try{args=JSON.parse(bytes);}catch{return denied(400,'22023');}
    if(!args||typeof args!=='object'||Object.keys(args).sort().join(',')!=='action,command,target')return denied(400,'22023');
    if(args.target!==actor.siteId)return denied();
    const {action,command}=args;
    const writing=action===write,readingKey=action==='receipt';
    if(!writing&&!readingKey&&!reads.includes(action))return denied(400,'22023');
    if((writing||readingKey)&&!uuid(command?.requestId))return denied(400,'22023');
    const original=writing||readingKey?originalKey(native,actor,command):null;
    const key=original&&native+'/'+actor.siteId+'/'+original.requestId;
    if(writing&&(frozen||uncertain.size||onWire.has(key)))return denied(503,'PT503');
    if((frozen||uncertain.size)&&!(readingKey&&uncertain.get(key)?.wireSHA256===original.wireSHA256))
      return denied(503,'PT503');
    const prior=originals.get(key);
    if(prior&&prior.original.wireSHA256!==original.wireSHA256)return denied(409,'PT409');
    ensureSocket();
    charge({rpc:1,...(writing?{nativeWrites:1}:readingKey?{keyReads:1}:{})});
    if(writing)onWire.add(key);
    const unknown=async()=>{
      if(writing&&!uncertain.has(key)){
        uncertain.set(key,original);
        spent.delete(key);
        await record({...original,state:'UNKNOWN'});
      }
    };
    let recorded=false,dispatched=false;
    try{
      if(writing){
        await record({...original,state:'dispatching'});
        recorded=true;
      }
      ensureSocket();
      if(writing){
        originals.set(key,{original,command});
      }
      dispatched=true;
      const {status,body}=await unixRpc(socketPath,native,args,token,'site_api',request.signal,max+1024);
      const shape=native==='j5_owner_appearance'||native==='j5_owner_method_pairs'?
        body?.state==='saved'&&body.snapshot?.siteId===actor.siteId:
        body?.state==='confirmed'&&body.siteId===actor.siteId;
      const outcome=status===200&&body?.requestId===original?.requestId&&shape;
      const rejection=[[400,'22023'],[403,'42501'],[409,'PT409'],[503,'PT503']]
        .some(([expected,code])=>expected===status&&body?.code===code)||
        native==='j5_owner_private_restore'&&status===404&&body?.code==='PT404';
      if(writing){
        if(!outcome&&!rejection){
          await unknown();
          return denied(503,'COMMIT_UNKNOWN');
        }
        await record({...original,state:outcome?'acknowledged':'rejected',status});
      }
      if(readingKey&&uncertain.has(key)&&outcome){
        if(!await independentlyConfirm(key))return denied(503,'COMMIT_UNKNOWN');
      }
      return Response.json(body,{status});
    }catch(error){
      if(dispatched)await unknown();
      else if(recorded)await record({...original,state:'not-dispatched'});
      throw error;
    }finally{
      if(writing)onWire.delete(key);
    }
  }
  async function independentlyConfirm(key){
    const row=originals.get(key);
    assert.ok(row&&!onWire.has(key),'J5_NATIVE_ORIGINAL_NOT_SETTLED');
    if(spent.has(key))return true;
    if(confirming.has(key))return confirming.get(key);
    const operation=(async()=>{
      charge({sql:1,keyReads:1});
      const confirmed=await observe(j5OriginalObservation({run,identity},row.original,row.command));
      assert.equal(typeof confirmed,'boolean','J5_NATIVE_OBSERVER_RESULT');
      if(confirmed){
        await record({...row.original,state:'persisted'});
        uncertain.delete(key);
        spent.add(key);
      }
      return confirmed;
    })();
    confirming.set(key,operation);
    try{return await operation;}
    finally{confirming.delete(key);}
  }
  return {
    fetch,
    freeze(){frozen=true;},
    async confirm(original){
      const key=original.native+'/'+original.siteId+'/'+original.requestId;
      assert.deepEqual(originals.get(key)?.original,original,'J5_NATIVE_UNKNOWN_ORIGINAL');
      return independentlyConfirm(key);
    },
    pending:()=>structuredClone([...uncertain.values()]),
  };
}
