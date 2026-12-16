import {observeApiLaunch,requireApiStop} from '../../scripts/shared/private-postgrest.node.mjs';
import { join } from 'node:path';
import { chmodSync, renameSync, writeFileSync } from 'node:fs';
import { TARGET } from '../../lib/config.ts';
import { startGoalCHostedTextPostgrest } from '../../scripts/s36-hosted/goal-c-text-postgrest.mjs';
import { readCredential } from '../sgp1/receiver-credentials.mjs';

if(import.meta.main){
  const controller=new AbortController();
  const stop=()=>controller.abort();
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
  let runtime;
  try{
    const directory=process.env.CREDENTIALS_DIRECTORY;
    const [password,identityToken,jwksSha256,caSha256,dbVersion]=await Promise.all(
      ['api-password','startup-token','jwks-sha256','ca-sha256','db-version'].map(name=>readCredential(directory,name)));
    const version = dbVersion.trim();
    if(!/^17001[12]$/.test(version))throw new Error('PHASE1_POSTGREST_VERSION');
    runtime=await observeApiLaunch(startGoalCHostedTextPostgrest,{projectRef:TARGET,authIssuer:'https://'+TARGET+'.supabase.co/auth/v1',
      serverVersionNum:Number(version),password:password.trimEnd(),identityToken:identityToken.trim(),jwksSha256:jwksSha256.trim(),
      caSha256:caSha256.trim(),caFile:join(directory,'db-ca'),binary:'/opt/ecv/current/bin/postgrest',groupAccess:true,
      socketPath:'/run/ecv-phase1-api/rpc/postgrest.sock',signal:controller.signal});
    writeFileSync('/run/ecv-phase1-api/readiness',version+'\n',{mode:0o600,flag:'wx'});
    chmodSync('/run/ecv-phase1-api/readiness',0o640);
    renameSync('/run/ecv-phase1-api/readiness','/run/ecv-phase1-api/ready');
    requireApiStop(await runtime.exited,controller.signal,null);
  }catch{
    console.error('Example CV Phase 1 PostgREST closed or unavailable');
    process.exitCode=1;
  }finally{await runtime?.close();}
}
