// Operator-only. No SQL writes, application privileges, CLI secrets or TLS fallback.
import {createRequire} from 'node:module';
import {createHash,X509Certificate} from 'node:crypto';
import {checkServerIdentity} from 'node:tls';
import {directHost,checkReadPermit} from '../../lib/hosted-identity.ts';

const require=createRequire(new URL('../../scripts/s36-hosted/package.json',import.meta.url));
const boot="(extract(epoch FROM pg_catalog.pg_postmaster_start_time())*1000000)::bigint::text";
function digestSql(project){
  directHost(project);
  return `(SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    'ecv-v5:${project}:'||system_identifier::text,'UTF8')),'hex') FROM pg_catalog.pg_control_system())`;
}

// Run this same SELECT via the management API scoped to the approved Ref.
export function identityQuery(project){
  const digest=digestSql(project);
  return `SELECT '${project}' AS project, current_user AS reader, current_database() AS database,
    current_setting('cluster_name') AS cluster,current_setting('server_version_num')::int AS pg,
    ${digest} AS "systemDigest",${boot} AS "bootMicros",
    floor(extract(epoch FROM clock_timestamp())*1000)::bigint::float8 AS "observedAt",
    (SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls
    WHERE current_user=session_user AND current_user='postgres' AND current_database()='postgres'`;
}

export function adminMismatch(target,live){
  if(!target.native)return '';
  return ` OR ${digestSql(target.project)} IS DISTINCT FROM '${target.native.systemDigest}'
${live?' OR '+boot+" IS DISTINCT FROM '"+target.native.bootMicros+"'":''}`;
}

// The RPC has no pg_control_system grant. Bind it to the same postmaster checked
// by the administrator on every install/open transaction. A restart closes calls.
export function bindRuntime(sql,name,t){
  if(!t.native)return sql;
  const checks=name==='phase1-admission.sql'?['session','intent']:name==='v5-install.sql'?['b2']:[];
  for(const tag of checks){
    const anchor='AS $'+tag+'$';
    const start=sql.indexOf(anchor);
    const body=sql.indexOf('\nBEGIN\n',start);
    if(start<0||sql.lastIndexOf(anchor)!==start||body<0||body>=sql.indexOf('$'+tag+'$',start+anchor.length))
      throw Error('V5_RUNTIME_ANCHOR');
    const at=body+'\nBEGIN\n'.length;
    sql=sql.slice(0,at)+` IF current_database()<>'postgres' OR current_setting('cluster_name')<>'${t.cluster}'
 OR current_setting('server_version_num')<>'${t.database.serverVersionNum}'
 OR ${boot} IS DISTINCT FROM '${t.native.bootMicros}'
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 OR clock_timestamp()<to_timestamp(${t.createdAt}/1000.0) OR clock_timestamp()>=to_timestamp(${t.expiresAt}/1000.0)
 THEN RAISE insufficient_privilege; END IF;
`+sql.slice(at);
  }
  return sql;
}

export function directConfig(project,ca,caSha256){
  const host=directHost(project);
  if(typeof ca!=='string'||createHash('sha256').update(ca).digest('hex')!==caSha256||
     !/^-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(ca)||
     !new X509Certificate(ca).ca)throw Error('HOSTED_CA');
  return {host,port:5432,user:'postgres',database:'postgres',
    options:'-c default_transaction_read_only=on -c search_path=pg_catalog',
    connectionTimeoutMillis:5000,query_timeout:5000,statement_timeout:4000,
    ssl:{servername:host,ca,rejectUnauthorized:true,minVersion:'TLSv1.2',
      checkServerIdentity(name,cert){
        if(name!==host)return Error('HOSTED_HOST');
        return checkServerIdentity(host,cert);
      }}};
}

export async function readDirectIdentity({permit,management,certificate,ca,password}){
  checkReadPermit(permit,management,certificate);
  const {project,caSha256}=permit;
  if(typeof password!=='string'||!password)throw Error('HOSTED_CREDENTIAL');
  const config=directConfig(project,ca,caSha256);
  const client=new (require('pg').Client)({...config,password});
  try{
    await client.connect();
    const socket=client.connection.stream;
    if(!socket.encrypted||!socket.authorized||socket.servername!==config.host||
       checkServerIdentity(config.host,socket.getPeerCertificate()))throw Error('HOSTED_TLS');
    checkReadPermit(permit,management,certificate);
    const {rows}=await client.query(identityQuery(project));
    checkReadPermit(permit,management,certificate);
    if(rows.length!==1||rows[0].tls!==true||
       ['project','database','reader','cluster','pg','systemDigest','bootMicros'].some(k=>rows[0][k]!==management[k]))
      throw Error('HOSTED_READING');
    return {...rows[0],host:config.host,port:config.port,sslmode:'verify-full',caSha256};
  }finally{await client.end();}
}
