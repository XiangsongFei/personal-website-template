// Local integration harness only. PostgreSQL runs as an unprivileged user on
// a private socket, with a fresh anonymous volume and no TCP or host mounts.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const database='ecv_s49_r02';
const socket='/var/run/postgresql';
const image='postgres:17.12';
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

export async function startPostgres(){
  const endpoint=await run(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  assert.match(endpoint,/^unix:\/\/\/[^\n]+$/,'A local Docker socket is required');
  const docker=(...args)=>run(['--host',endpoint,...args]);
  const digest=await docker('image','inspect',image,'--format','{{.Id}}');
  assert.match(digest,/^sha256:[a-f0-9]{64}$/);
  const name='ecv-s5-'+randomUUID();
  const id=await docker('create','--pull=never','--network','none','--user','postgres','--name',name,
    '--entrypoint','/bin/sh',digest,'-ec',`
      if [ ! -s "$PGDATA/PG_VERSION" ]; then
        initdb --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8 -D "$PGDATA"
      fi
      exec postgres -D "$PGDATA" -c listen_addresses= -c unix_socket_directories=${socket}
    `);
  assert.match(id,/^[a-f0-9]{64}$/);
  let closed=false;
  const psql=(text,role,db)=>run(['--host',endpoint,'exec','-i',id,'psql','-XAtqw',
    '-h',socket,'-U',role,'-d',db,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-f','-'],text);
  async function sql(text,role='postgres'){
    assert.ok(!closed&&roles.has(role)&&typeof text==='string','Invalid local PostgreSQL request');
    return psql(text,role,database);
  }
  async function boot(){
    await docker('start',id);
    await docker('exec',id,'/bin/sh','-ec',`
      i=0
      until pg_isready -q -h ${socket} -U postgres; do
        i=$((i+1))
        [ "$i" -lt 150 ] || exit 1
        sleep .1
      done
    `);
    return psql(`SELECT system_identifier FROM pg_control_system()
      WHERE current_setting('server_version_num')='170012' AND current_setting('listen_addresses')=''
        AND inet_server_addr() IS NULL AND current_setting('fsync')='on'`,'postgres','postgres');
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
    await psql('CREATE DATABASE '+database,'postgres','postgres');
    async function restart(){
      assert.ok(!closed);
      await stop();
      assert.equal(await boot(),systemId,'PostgreSQL cluster changed during restart');
    }
    return {id,sql,restart,close};
  }catch(error){
    try{await close();}
    catch(cleanup){throw new AggregateError([error,cleanup],'PostgreSQL startup and cleanup failed');}
    throw error;
  }
}
