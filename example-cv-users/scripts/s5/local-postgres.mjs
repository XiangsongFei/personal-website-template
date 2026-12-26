// Local integration harness only. PostgreSQL runs as an unprivileged user on
// a private socket, with a fresh anonymous volume and no TCP or host mounts.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const database='ecv_s49_r02';
const socket='/var/run/postgresql';
const roles=new Set(['postgres','s5_gateway','s5_visitor','s5_identity','authenticator']);

function run(args,input=''){
  return new Promise((resolve,reject)=>{
    let pipeError;
    const child=execFile('docker',args,{
      timeout:45_000,maxBuffer:16*1024*1024,env:{PATH:process.env.PATH,HOME:process.env.HOME},
    },(error,stdout,stderr)=>{
      if(error){
        // Pass structured SQLSTATE to the RPC layer without logging command
        // bodies, exception details, or the failing row.
        const match=/(?:ERROR|FATAL|PANIC):\s+([A-Z0-9]{5}):/.exec(stderr);
        if(match)return reject(Object.assign(new Error('PostgreSQL '+match[1]+' '+(stderr.match(/psql:[^:]+:\d+/)?.[0]??'')),{code:match[1]}));
        return reject(error);
      }
      if(pipeError)return reject(pipeError);
      resolve(stdout.trim());
    });
    child.stdin.on('error',error=>{pipeError=error;});
    child.stdin.end(input);
  });
}

export async function startPostgres({roleFixture=false,s8=false}={}){
  // Both allowlisted local variants must pass the exact PG 17.12 durability check below.
  const image=s8||process.env.ECV_PG17_VARIANT==='bookworm'?'postgres:17.12-bookworm':'postgres:17.12';
  const bootstrap=roleFixture?'supabase_admin':'postgres';
  let tls=false;
  const endpoint=await run(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  assert.match(endpoint,/^unix:\/\/\/[^\n]+$/,'A local Docker socket is required');
  const docker=(...args)=>run(['--host',endpoint,...args]);
  const digest=await docker('image','inspect',image,'--format','{{.Id}}');
  assert.match(digest,/^sha256:[a-f0-9]{64}$/);
  const name='ecv-s5-'+randomUUID();
  const id=await docker('create','--pull=never','--network','none','--user','postgres','--name',name,
    '--entrypoint','/bin/sh',digest,'-ec',`
      if [ ! -s "$PGDATA/PG_VERSION" ]; then
        initdb ${roleFixture?'-U supabase_admin':''} --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8 -D "$PGDATA"
      fi
      if [ -f "$PGDATA/s5-mtls" ]; then
        exec postgres -D "$PGDATA" -c listen_addresses=127.0.0.1 -c unix_socket_directories=${socket} \\
          -c ssl=on -c ssl_ca_file=ca.crt -c ssl_cert_file=server.crt -c ssl_key_file=server.key
      fi
      exec postgres -D "$PGDATA" -c listen_addresses= -c unix_socket_directories=${socket}
    `);
  assert.match(id,/^[a-f0-9]{64}$/);
  let closed=false;
  const psql=(text,role,db,secure=false)=>run(['--host',endpoint,'exec','-i',
    ...(secure?['-e','PGSSLMODE=verify-full','-e','PGSSLROOTCERT=/var/lib/postgresql/data/ca.crt',
      '-e','PGSSLCERT=/var/lib/postgresql/data/client.crt','-e','PGSSLKEY=/var/lib/postgresql/data/client.key']:[]),
    id,'psql','-XAtqw','-h',secure?'127.0.0.1':socket,'-U',role,'-d',db,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-f','-'],text);
  async function sql(text,role='postgres'){
    assert.ok(!closed&&(roles.has(role)||s8&&role==='s8_search')&&typeof text==='string','Invalid local PostgreSQL request');
    return psql(text,role,tls?'postgres':database,tls&&role==='postgres');
  }
  async function boot(){
    await docker('start',id);
    await docker('exec',id,'/bin/sh','-ec',`
      i=0
      until pg_isready -q -h ${socket} -U ${bootstrap} -d postgres; do
        i=$((i+1))
        [ "$i" -lt 150 ] || exit 1
        sleep .1
      done
    `);
    return psql(`SELECT system_identifier FROM pg_control_system()
      WHERE current_setting('server_version_num')='170012' AND current_setting('listen_addresses')='${tls?'127.0.0.1':''}'
        AND inet_server_addr() IS NULL AND current_setting('fsync')='on'`,bootstrap,'postgres');
  }
  async function stop(){
    await docker('stop','--signal','SIGINT','--timeout','30',id);
    assert.equal(await docker('inspect','--format','{{.State.ExitCode}}',id),'0','PostgreSQL did not exit cleanly');
  }
  async function close(){
    if(closed)return;
    try{await stop();}
    finally{
      await docker('rm','-v',id);
      closed=true;
    }
  }
  try{
    const systemId=await boot();
    assert.match(systemId,/^\d+$/,'PostgreSQL version, socket or durability check failed');
    if(roleFixture){
      await psql('CREATE ROLE postgres LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS INHERIT;',bootstrap,'postgres');
    }
    await psql('CREATE DATABASE '+database+' OWNER postgres',bootstrap,'postgres');
    async function restart(){
      assert.ok(!closed);
      await stop();
      assert.equal(await boot(),systemId,'PostgreSQL cluster changed during restart');
    }
    if(!roleFixture)return {id,sql,restart,close};
    async function enableInstallerTLS(){
      assert.ok(!closed&&!tls);
      // Only the two databases of this brand-new disposable cluster are used.
      // Keep keys entirely inside the container. No published host ports.
      await docker('exec',id,'/bin/sh','-ec',`
        cd "$PGDATA"
        umask 077
        openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=S5-fixture -keyout ca.key -out ca.crt
        openssl req -new -newkey rsa:2048 -nodes -subj /CN=127.0.0.1 -keyout server.key -out server.csr
        echo 'subjectAltName=IP:127.0.0.1' >server.ext
        openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 1 -extfile server.ext -out server.crt
        openssl req -new -newkey rsa:2048 -nodes -subj /CN=postgres -keyout client.key -out client.csr
        openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 1 -out client.crt
        echo 'hostssl postgres postgres 127.0.0.1/32 cert' >new-hba
        cat pg_hba.conf >>new-hba
        mv new-hba pg_hba.conf
        touch s5-mtls
      `);
      await psql('ALTER DATABASE postgres RENAME TO s5_blank; ALTER DATABASE '+database+' RENAME TO postgres;',bootstrap,'template1');
      tls=true;
      await restart();
      assert.equal(await sql("SELECT ssl AND client_dn='/CN=postgres' FROM pg_stat_ssl WHERE pid=pg_backend_pid()"),'t');
    }
    return {id,sql,restart,close,enableInstallerTLS};
  }catch(error){
    try{await close();}
    catch(cleanup){throw new AggregateError([error,cleanup],'PostgreSQL startup and cleanup failed');}
    throw error;
  }
}
