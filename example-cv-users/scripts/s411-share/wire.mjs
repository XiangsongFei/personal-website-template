import assert from 'node:assert/strict';
import {request} from 'node:https';
import {ownerSharePath,recipientPdfPath,recipientSharePath} from '../../lib/pdf-share/contract.ts';

const safePath=/^\/(?:api\/(?:resume-shares(?:\/receipt)?|files(?:\/upload|\/reference|\/[a-f0-9-]+\/content|\/operations\/[a-f0-9-]+)?|sites\/history\/activity)|share\/resume(?:\/pdf)?|dashboard\/files)$/;

export function localShareHttp(origin,path,{method='GET',headers={},body,agent}={}){
  assert.match(origin,/^https:\/\/(?:localhost|127[.]0[.]0[.]1):\d+$/);
  assert.match(path,safePath);
  assert.ok(!Object.hasOwn(headers,'referer'));
  return new Promise((resolve,reject)=>{
    const wire=request(origin+path,{headers,method,agent,rejectUnauthorized:false,signal:AbortSignal.timeout(18_000)},async reply=>{
      try{
        const parts=[];
        let size=0;
        for await(const part of reply){
          size+=part.length;
          if(size>5*1024*1024){reply.destroy();throw Error('SHARE_LOCAL_BODY_LIMIT');}
          parts.push(part);
        }
        assert.ok(reply.complete);
        const data=Buffer.concat(parts);
        resolve({status:reply.statusCode,headers:reply.headers,bytes:data,reusedSocket:wire.reusedSocket,
          json:()=>JSON.parse(data.toString('utf8'))});
      }catch(error){reject(error);}
    });
    wire.once('error',reject);
    wire.end(body);
  });
}

export function shareClients({origin,recipientOrigin,headersFor,agent,observe}){
  async function request(origin,path,options){
    const reply=await localShareHttp(origin,path,options);
    observe?.(reply);
    return reply;
  }
  function owner(actor,path,{method='GET',headers={},body,warm=false}={}){
    return request(origin,path,{method,headers:{...headersFor(actor),...headers,
      ...(method!=='GET'?{origin}:{}),...(body!==undefined?{'content-length':Buffer.byteLength(body)}:{})},body,agent:warm?agent:undefined});
  }
  return {
    owner,
    list:(actor,headers,options)=>owner(actor,ownerSharePath,{headers,...options}),
    submit:(actor,command)=>owner(actor,ownerSharePath,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)}),
    receipt:(actor,query)=>owner(actor,ownerSharePath+'/receipt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(query)}),
    recipient:(token,{method='GET',headers={},warm=false}={})=>request(recipientOrigin,recipientPdfPath,{
      method,agent:warm?agent:undefined,headers:{...headers,...(token?{authorization:'Bearer '+token}:{})},
    }),
    recipientPage:()=>request(recipientOrigin,recipientSharePath),
  };
}
