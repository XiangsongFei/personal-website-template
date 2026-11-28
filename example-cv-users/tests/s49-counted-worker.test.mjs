import assert from 'node:assert/strict';
import {request} from 'node:https';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {createS49Budget} from '../scripts/s49/budget.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';

function wire(origin,path,{method='GET',headers={},body}={}){
  return new Promise((resolve,reject)=>{
    const req=request(origin+path,{method,headers,rejectUnauthorized:false,agent:false},async reply=>{
      try{
        const parts=[];
        for await(const part of reply)parts.push(part);
        resolve({status:reply.statusCode,headers:reply.headers,body:Buffer.concat(parts)});
      }catch(error){reject(error);}
    });
    req.once('error',reject);
    req.end(body);
  });
}

test('serves the built Worker through the counted TLS listener and keeps cookies and asset credentials separate',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-gateway-'));
  const auth=await realAuthority();
  const budget=createS49Budget();
  const seen=[];
  let worker;
  try{
    worker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY,fromWorker:async req=>{
      const url=new URL(req.url);
      const label=url.pathname.split('/').at(-1);
      budget.http('auth',label==='jwks.json'?'jwks':label);
      return auth.fetch(req);
    }},budget,recordHttp:row=>seen.push(row),recordDispatched:()=>assert.fail('No upload ran')});
    const {origin}=worker;
    const body=JSON.stringify({email:'user-a@example.invalid',password:TEST_PASSWORD});
    const login=await wire(origin,'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json',
      'content-length':Buffer.byteLength(body)},body});
    assert.equal(login.status,200);
    const cookie=login.headers['set-cookie'].find(row=>row.startsWith('__Host-ecv-users-session')).split(';')[0];
    const head=await wire(origin,'/dashboard/files',{method:'HEAD',headers:{cookie}});
    assert.equal(head.status,200);
    const scope=head.headers[workspaceScopeHeader.toLowerCase()];
    assert.match(scope,/^[a-f0-9]{64}$/);
    const headers={cookie,[workspaceScopeHeader]:scope};
    const closed=await wire(origin,'/api/files',{headers});
    assert.equal(closed.status,503);
    const siteId=crypto.randomUUID();
    worker.bindAssets(input=>{
      assert.equal(input.headers.get('cookie'),null);
      assert.match(input.headers.get('authorization'),/^Bearer [\w.-]+$/);
      return Response.json({siteId,projectIds:[],references:{},revision:0,capabilities:{png:true,pdf:true},files:[]});
    });
    const catalog=await wire(origin,'/api/files',{headers});
    assert.equal(catalog.status,200);
    assert.equal(JSON.parse(catalog.body).siteId,siteId);
    assert.match(catalog.headers['cache-control'],/no-store/);
    const anonymous=await wire(origin,'/api/files');
    assert.equal(anonymous.status,401);
    assert.equal(budget.snapshot().routes['worker/file_catalog'],3);
    assert.equal(budget.snapshot().routes['worker/dashboard'],1);
    assert.equal(budget.snapshot().routes['worker/login'],1);
    assert.ok(budget.snapshot().routes['auth/user']>=3);
    assert.ok(seen.filter(row=>row.route==='file_catalog').every(row=>row.noStore));
  }finally{
    try{if(worker)assert.equal(await worker.close(),true);}
    finally{await rm(root,{recursive:true});}
  }
});
