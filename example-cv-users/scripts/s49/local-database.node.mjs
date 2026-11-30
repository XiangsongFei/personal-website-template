import {createRequire} from 'node:module';
import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {s49StockSource} from './isolated-stack.mjs';

const witnessRole='ecv_s49_witness_login';
const verifierRole='ecv_s49_verifier_login';
export const shareReaderRole='ecv_pdf_share_reader_login';
const targetDatabase='ecv_s49_r02';
const attestSql=`SELECT current_database() AS database, session_user::text AS login,
  current_user::text AS role, inet_server_addr() IS NULL AS unix_socket,
  current_setting('listen_addresses')='' AS tcp_closed,
  current_setting('transaction_read_only')='on' AS read_only`;

function privateDirectory(path){
  if(!isAbsolute(path)||realpathSync(path)!==path)throw Error('S49_SOCKET_NOT_PINNED');
  const metadata=lstatSync(path);
  if(!metadata.isDirectory()||metadata.uid!==process.getuid()||(metadata.mode&0o077)!==0)
    throw Error('S49_SOCKET_NOT_PRIVATE');
}

export function openS49DatabaseTransport({socketDirectory,port,storageSource,admitObservation,share=false}){
  privateDirectory(socketDirectory);
  if(!Number.isInteger(port)||port<1024||port>65535||typeof admitObservation!=='function')
    throw Error('S49_DATABASE_TRANSPORT_UNBOUND');
  const authorizedSource=s49StockSource(share?'share':undefined);
  if(authorizedSource!==storageSource)throw Error('S49_POSTGRES_DRIVER_NOT_PINNED');
  const require=createRequire(join(authorizedSource,'package.json'));
  const {Pool}=require('pg');
  const options={
    host:socketDirectory,port,database:targetDatabase,password:'',ssl:false,
    max:1,connectionTimeoutMillis:2000,idleTimeoutMillis:2000,
    statement_timeout:4000,lock_timeout:2000,idle_in_transaction_session_timeout:6000,
  };
  const witness=new Pool({...options,user:witnessRole,application_name:'s49-independent-witness'});
  const verifier=new Pool({...options,user:verifierRole,application_name:'s49-independent-verifier'});
  const reader=share?new Pool({...options,user:shareReaderRole,application_name:'s411-share-reader'}):undefined;

  // Attest inside the same transaction and on the same connection as the
  // operation. A timeout is never retried. The caller reconciles its original
  // request if it cannot prove whether COMMIT was acknowledged.
  async function transaction(pool,role,readOnly,sql,params,signal){
    signal?.throwIfAborted();
    if(readOnly||role===shareReaderRole)await admitObservation();
    const client=await pool.connect();
    let finished=false;
    let discard=false;
    try{
      await client.query(readOnly?'BEGIN READ ONLY':'BEGIN READ WRITE');
      const {rows:[binding]}=await client.query(attestSql);
      if(binding?.database!==targetDatabase||binding.login!==role||binding.role!==role||
        binding.unix_socket!==true||binding.tcp_closed!==true||binding.read_only!==readOnly)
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
    executeVerifier:(sql,params,signal)=>transaction(verifier,verifierRole,false,sql,params,signal),
    ...(reader?{queryAsShareReader:(sql,params,signal)=>transaction(reader,shareReaderRole,false,sql,params,signal)}:{}),
    close:()=>Promise.all([witness.end(),verifier.end(),reader?.end()]),
  };
}
