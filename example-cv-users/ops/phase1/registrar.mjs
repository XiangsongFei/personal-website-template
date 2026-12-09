import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { TARGET } from '../../lib/config.ts';
import { createPhaseOneRegistrar } from '../../lib/business/phase1-registration.node.mjs';
import { readCredential } from '../sgp1/receiver-credentials.mjs';

const require=createRequire(new URL('../../scripts/s36-hosted/package.json',import.meta.url));
export const registrarSocket='/run/ecv-phase1-registrar.sock';

export function registrarServer(register) {
  return createServer({headersTimeout:2500,requestTimeout:3500,maxHeaderSize:4096},async (req,res)=>{
    const signal=AbortSignal.timeout(3000);
    try {
      if(req.method!=='POST'||req.url!=='/register'||req.headers['content-type']!=='application/json'||req.headers.authorization)
        return res.writeHead(404).end();
      const chunks=[];
      let size=0;
      for await(const part of req){
        signal.throwIfAborted();
        size+=part.length;
        if(size>2048)throw new Error('PHASE1_REGISTRAR_SIZE');
        chunks.push(part);
      }
      if(!req.complete)throw new Error('PHASE1_REGISTRAR_BODY');
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
      const proof=JSON.parse(raw);
      if(JSON.stringify(proof)!==raw)throw new Error('PHASE1_REGISTRAR_BODY');
      await register(proof,signal);
      return res.writeHead(204,{'Cache-Control':'no-store'}).end();
    } catch {
      if(!res.destroyed)res.writeHead(503,{'Cache-Control':'no-store'}).end();
    }
  });
}

if(import.meta.main){
  try{
    if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1'||process.env.LISTEN_FDNAMES!=='phase1-registrar')
      throw new Error('PHASE1_REGISTRAR_SOCKET');
    const directory=process.env.CREDENTIALS_DIRECTORY;
    const [ca,expected,password]=await Promise.all(['db-ca','ca-sha256','registrar-password'].map(name=>readCredential(directory,name)));
    if(createHash('sha256').update(ca).digest('hex')!==expected.trim())throw new Error('PHASE1_REGISTRAR_CA');
    const server=registrarServer(createPhaseOneRegistrar({project:TARGET,Client:require('pg').Client,ca,password:password.trimEnd()}));
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({fd:3},resolve);});
    const stop=()=>server.close();
    process.once('SIGTERM',stop);
    process.once('SIGINT',stop);
  }catch{
    console.error('Example CV Phase 1 registrar closed or unavailable');
    process.exitCode=1;
  }
}
