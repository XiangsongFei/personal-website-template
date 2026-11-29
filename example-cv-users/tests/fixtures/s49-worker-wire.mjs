import assert from 'node:assert/strict';
import {request} from 'node:https';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {TEST_PASSWORD} from '../auth-fixture.mjs';

export function wire(origin,path,{method='GET',headers={},body}={}){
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

export async function ownerHeaders(origin,email){
  const body=JSON.stringify({email,password:TEST_PASSWORD});
  const login=await wire(origin,'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json',
    'content-length':Buffer.byteLength(body)},body});
  assert.equal(login.status,200);
  const cookie=login.headers['set-cookie'].find(row=>row.startsWith('__Host-ecv-users-session')).split(';')[0];
  const head=await wire(origin,'/dashboard/files',{method:'HEAD',headers:{cookie}});
  assert.equal(head.status,200);
  const scopeHeader=workspaceScopeHeader.toLowerCase();
  const scope=head.headers[scopeHeader];
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,[scopeHeader]:scope};
}
