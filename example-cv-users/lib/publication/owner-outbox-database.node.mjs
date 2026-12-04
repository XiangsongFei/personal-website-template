import {TARGET} from '../config.ts';

const directHost='db.'+TARGET+'.supabase.co';
const sessionPooler=/^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/;
const senderRole='ecv_owner_outbox_login';
const recipientRole='ecv_owner_invalidation_login';
const identitySQL=`SELECT current_database()='postgres' AND session_user=$1::name
  AND current_user=session_user AS authorized,
  pg_catalog.set_config('search_path','pg_catalog',true),
  pg_catalog.set_config('statement_timeout',$2,true),
  pg_catalog.set_config('lock_timeout',$2,true)`;

async function beforeDeadline(operation,signal){
  signal.throwIfAborted();
  let abort;
  const stopped=new Promise((_,reject)=>{
    abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
  });
  try{return await Promise.race([operation(),stopped]);}
  finally{signal.removeEventListener('abort',abort);}
}

// Each operation owns one verified PostgreSQL connection and one transaction.
// Query text comes from the sender or recipient module. No HTTP input selects a role.
function createOutboxQuery({Client,host,ca,readPassword,timeoutMs}={},role){
  const pooled=typeof host==='string'&&sessionPooler.test(host);
  if((!pooled&&host!==directHost)||typeof Client!=='function'||typeof readPassword!=='function'||
     typeof ca!=='string'||!ca.trim().length||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>3000){
    throw Error('OUTBOX_DATABASE_NOT_CONFIGURED');
  }
  const user=pooled?role+'.'+TARGET:role;
  return async function query(sql,values,requestSignal){
    const timeout=AbortSignal.timeout(timeoutMs);
    const signal=requestSignal?AbortSignal.any([requestSignal,timeout]):timeout;
    signal.throwIfAborted();
    const client=new Client({
      host,port:5432,database:'postgres',user,application_name:role,
      ssl:{ca,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2'},
      connectionTimeoutMillis:timeoutMs,query_timeout:timeoutMs,
      async password(){
        const password=await beforeDeadline(readPassword,signal);
        if(typeof password!=='string'||!password.length)throw Error('OUTBOX_DATABASE_NOT_CONFIGURED');
        return password;
      },
    });
    // pg may emit a connection error between operations.
    client.on('error',()=>{});
    const run=(text,params)=>beforeDeadline(()=>client.query(text,params),signal);
    try{
      await beforeDeadline(()=>client.connect(),signal);
      await run('BEGIN');
      const identity=await run(identitySQL,[role,String(timeoutMs)]);
      if(identity.rows?.length!==1||identity.rows[0]?.authorized!==true)throw Error('OUTBOX_DATABASE_IDENTITY');
      const result=await run(sql,values);
      if(result.command!=='SELECT'||!Array.isArray(result.rows))throw Error('OUTBOX_DATABASE_RESULT');
      const commit=await run('COMMIT');
      if(commit.command!=='COMMIT')throw Error('OUTBOX_DATABASE_UNKNOWN');
      signal.throwIfAborted();
      return result.rows;
    }finally{
      // Closing the connection drops an uncommitted transaction. Never retry a
      // statement here. The sender reconciles the original event on an uncertain commit.
      await beforeDeadline(()=>client.end(),AbortSignal.timeout(timeoutMs));
    }
  };
}

export function resolveOutboxSenderQuery(query,database){
  return resolveOutboxQuery(query,database,senderRole);
}

export function resolveOutboxRecipientQuery(query,database){
  return resolveOutboxQuery(query,database,recipientRole);
}

function resolveOutboxQuery(query,database,role){
  if(database===undefined)return query;
  if(query!==undefined)throw Error('OUTBOX_DATABASE_NOT_CONFIGURED');
  return createOutboxQuery(database,role);
}
