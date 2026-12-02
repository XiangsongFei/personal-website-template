import {createRequire} from 'node:module';
import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {s49StockSource} from './isolated-stack.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j6NativeTarget} from '../j6/native-target.mjs';

const witnessRole='ecv_s49_witness_login';
const verifierRole='ecv_s49_verifier_login';
export const shareReaderRole='ecv_pdf_share_reader_login';
const targetDatabase='ecv_s49_r02';
const attestBase=`SELECT current_database() AS database, session_user::text AS login,
  current_user::text AS role, inet_server_addr() IS NULL AS unix_socket,
  current_setting('listen_addresses')='' AS tcp_closed,
  current_setting('transaction_read_only')='on' AS read_only`;

function privateDirectory(path){
  if(!isAbsolute(path)||realpathSync(path)!==path)throw Error('S49_SOCKET_NOT_PINNED');
  const metadata=lstatSync(path);
  if(!metadata.isDirectory()||metadata.uid!==process.getuid()||(metadata.mode&0o077)!==0)
    throw Error('S49_SOCKET_NOT_PRIVATE');
}

export function openS49DatabaseTransport({socketDirectory,port,storageSource,admitObservation,admitMutation,share=false,j4Run,j5Run,j6FileRun}){
  if([j4Run,j5Run,j6FileRun].filter(run=>run!==undefined).length>1)throw Error('S49_DATABASE_TRANSPORT_AMBIGUOUS');
  const dedicatedShare=share&&typeof j6FileRun==='string'&&/^j6-c-[a-f0-9]{16}$/.test(j6FileRun);
  if(j4Run!==undefined){
    if(!/^j4-[a-f0-9]{16}$/.test(j4Run)||share||port!==55474||typeof admitMutation!=='function'||
      socketDirectory!=='/private/tmp/ecv-'+j4Run+'/pgsock'||storageSource!=='/private/tmp/ecv-'+j4Run+'/stock-storage')
      throw Error('J4_DATABASE_TRANSPORT_NOT_PINNED');
  }
  if(j5Run!==undefined||j6FileRun!==undefined){
    if(j6FileRun!==undefined&&!/^j6-[bc]-[a-f0-9]{16}$/.test(j6FileRun))throw Error('J6_B_DATABASE_TRANSPORT_NOT_PINNED');
    const target=j6FileRun!==undefined?j6NativeTarget(j6FileRun):j5NativeTarget(j5Run);
    if(share&&!dedicatedShare||port!==target.postgresSocketPort||!dedicatedShare&&typeof admitMutation!=='function'||
      socketDirectory!==target.socket||storageSource!==join(target.root,'stock-storage'))
      throw Error(j6FileRun!==undefined?'J6_B_DATABASE_TRANSPORT_NOT_PINNED':'J5_DATABASE_TRANSPORT_NOT_PINNED');
  }
  const dedicatedRun=j4Run??j5Run??j6FileRun;
  if(dedicatedRun)privateDirectory(storageSource);
  privateDirectory(socketDirectory);
  if(!Number.isInteger(port)||port<1024||port>65535||typeof admitObservation!=='function')
    throw Error('S49_DATABASE_TRANSPORT_UNBOUND');
  const authorizedSource=dedicatedRun?storageSource:s49StockSource(share?'share':undefined);
  if(authorizedSource!==storageSource)throw Error('S49_POSTGRES_DRIVER_NOT_PINNED');
  const require=createRequire(join(authorizedSource,'package.json'));
  const {Pool}=require('pg');
  const options={
    host:socketDirectory,port,database:targetDatabase,password:'',ssl:false,
    max:1,connectionTimeoutMillis:2000,idleTimeoutMillis:2000,
    statement_timeout:4000,lock_timeout:2000,idle_in_transaction_session_timeout:6000,
  };
  const attestSql=dedicatedRun?attestBase+`, current_setting('j1a.run',true) AS run_marker,
    current_setting('port') AS port, current_setting('server_version_num') AS server_version`:attestBase;
  const witness=new Pool({...options,user:witnessRole,application_name:'s49-independent-witness'});
  const verifier=new Pool({...options,user:verifierRole,application_name:'s49-independent-verifier'});
  const reader=share?new Pool({...options,user:shareReaderRole,application_name:'s411-share-reader'}):undefined;

  // Attest inside the same transaction and on the same connection as the
  // operation. A timeout is never retried. The caller reconciles its original
  // request if it cannot prove whether COMMIT was acknowledged.
  async function transaction(pool,role,readOnly,sql,params,signal){
    signal?.throwIfAborted();
    if(readOnly||role===shareReaderRole)await admitObservation();
    else if(dedicatedRun)await admitMutation();
    const client=await pool.connect();
    let finished=false;
    let discard=false;
    try{
      await client.query(readOnly?'BEGIN READ ONLY':'BEGIN READ WRITE');
      const {rows:[binding]}=await client.query(attestSql);
      if(binding?.database!==targetDatabase||binding.login!==role||binding.role!==role||
        binding.unix_socket!==true||binding.tcp_closed!==true||binding.read_only!==readOnly||
        (dedicatedRun&&(binding.run_marker!==dedicatedRun||binding.port!==String(port)||binding.server_version!=='170012')))
        throw Error('S49_DATABASE_CONNECTION_MISMATCH');
      signal?.throwIfAborted();
      const {rows}=await client.query(sql,params);
      signal?.throwIfAborted();
      await client.query('COMMIT');
      finished=true;
      return rows;
    }finally{
      if(!finished){
        try{await client.query('ROLLBACK');}catch{discard=true;}
      }
      client.release(discard);
    }
  }

  return {
    readOnlyQuery:(sql,params,signal)=>transaction(witness,witnessRole,true,sql,params,signal),
    ...(!dedicatedShare?{executeVerifier:(sql,params,signal)=>transaction(verifier,verifierRole,false,sql,params,signal)}:{}),
    ...(reader?{queryAsShareReader:(sql,params,signal)=>transaction(reader,shareReaderRole,false,sql,params,signal)}:{}),
    close:()=>Promise.all([witness.end(),verifier.end(),reader?.end()]),
  };
}
