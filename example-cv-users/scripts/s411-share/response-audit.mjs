import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Transform} from 'node:stream';
import {setTimeout as wait} from 'node:timers/promises';
import {brotliDecompressSync,gunzipSync,inflateSync} from 'node:zlib';

const decode={'br':brotliDecompressSync,'gzip':gunzipSync,'deflate':inflateSync};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

function tokenHits(bytes,tokens){
  const literal=bytes.toString('latin1');
  const normalize=text=>text
    .replace(/%([a-f\d]{2})/gi,(_,value)=>String.fromCharCode(parseInt(value,16)))
    .replace(/\\u00([a-f\d]{2})/gi,(_,value)=>String.fromCharCode(parseInt(value,16)));
  const once=normalize(literal),twice=normalize(once);
  return [...tokens].filter(token=>{
    const value=Buffer.from(token);
    return [literal,once,twice].some(text=>text.includes(token))||
      literal.includes(value.toString('base64url'))||literal.includes(value.toString('base64'));
  }).length;
}

// Retain the bytes only in memory until the browser-generated tokens are
// known. The audit result contains route labels and counts, never the bytes.
export function createShareResponseAudit({byteLimit=128*1024*1024}={}){
  const responses=[];
  const requests=new Map();
  const browserIds={chrome:new Set(),safari:new Set()};
  const browserFaults={chrome:0,safari:0};
  const gatewayErrors={};
  let size=0,overflow=false,active=0,finished=false;
  function keep(bytes){
    size+=bytes.length;
    if(size>byteLimit)overflow=true;
    return overflow?null:bytes;
  }
  function request({method,url,headers,browser}){
    assert.equal(finished,false,'Unexpected request after response audit cutoff');
    const id=requests.size+1;
    // The bearer in the recipient request's Authorization header is expected.
    // Every other request header, and every URL, is subject to the audit.
    const safeHeaders={...headers};
    if(url==='/share/resume/pdf'&&['GET','HEAD'].includes(method))delete safeHeaders.authorization;
    requests.set(id,{method,browser,inbound:keep(Buffer.from(JSON.stringify({url,headers:safeHeaders}))),responses:0});
    return id;
  }
  function response({requestId,route,status,headers,browser,hasBody},completeBody){
    if(finished)return;
    if(requestId!==undefined){
      assert.ok(requests.has(requestId),'Response has no ingress record');
      requests.get(requestId).responses++;
    }
    const item={requestId,route,status,browser,contentEncoding:headers['content-encoding'],
      contentLength:headers['content-length'],noStore:/\bno-store\b/.test(headers['cache-control']??''),
      headers:keep(Buffer.from(JSON.stringify(headers))),chunks:[],complete:!hasBody||completeBody!==undefined};
    responses.push(item);
    if(completeBody!==undefined){
      const saved=keep(completeBody);
      if(saved)item.chunks.push(saved);
      return;
    }
    if(!hasBody)return;
    active++;
    const tap=new Transform({
      transform(chunk,_encoding,done){
        const saved=keep(chunk);
        if(saved)item.chunks.push(saved);
        done(null,chunk);
      },
    });
    tap.once('end',()=>{item.complete=true;});
    tap.once('close',()=>active--);
    return tap;
  }
  function browserObserved(browser,ids,unmatched=0){
    for(const id of ids)browserIds[browser].add(id);
    browserFaults[browser]+=unmatched;
  }
  function gatewayFault(kind,error,socket,settled){
    const code=typeof error.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)?error.code:'OTHER';
    const bytes=socket.bytesRead>0?'bytes':'none';
    const category=kind+':'+code+':'+bytes+(settled?':completed-http':'');
    gatewayErrors[category]=(gatewayErrors[category]??0)+1;
  }
  async function scan(tokens,{settle=true}={}){
    assert.equal(finished,false);
    assert.ok(tokens.size>0,'Response audit requires the actual test tokens');
    const deadline=performance.now()+4000;
    while(settle&&(active||responses.length<requests.size)&&performance.now()<deadline)await wait(20);
    assert.equal(finished,false);
    finished=true;
    try{
      assert.equal(overflow,false,'Response audit exceeded its in-memory limit');
      const matches=[];
      const browsers={chrome:0,safari:0,other:0};
      const safariPdfDenials={responses:0,completeEmptyNoStore:0};
      const index=[];
      let unreadable=0,uncorrelated=0;
      let interrupted=0;
      let decodedSize=0;
      for(const [position,item] of responses.entries()){
        browsers[item.browser]++;
        const body=Buffer.concat(item.chunks);
        const inbound=requests.get(item.requestId);
        if(requests.size&&!inbound)uncorrelated++;
        const incomplete=!item.complete||inbound?.method!=='HEAD'&&![204,304].includes(item.status)&&item.contentLength!==undefined&&
            Number(item.contentLength)!==body.length;
        if(incomplete)interrupted++;
        if(item.browser==='safari'&&item.route==='recipient_pdf'&&item.status===410){
          safariPdfDenials.responses++;
          if(item.complete&&body.length===0&&item.noStore)safariPdfDenials.completeEmptyNoStore++;
        }
        const surfaces=[['headers',item.headers],['body',body]];
        if(body.length&&item.contentEncoding&&item.contentEncoding!=='identity'){
          try{
            let decoded=body;
            for(const encoding of item.contentEncoding.toLowerCase().split(',').map(value=>value.trim()).reverse()){
              if(encoding==='identity')continue;
              assert.ok(Object.hasOwn(decode,encoding));
              decoded=decode[encoding](decoded,{maxOutputLength:byteLimit});
            }
            decodedSize+=decoded.length;
            assert.ok(decodedSize<=byteLimit,'Decoded response limit exceeded');
            surfaces.push(['decoded body',decoded]);
          }catch{unreadable++;}
        }
        if(inbound)surfaces.push(['request URL or headers',inbound.inbound]);
        for(const [surface,bytes] of surfaces){
          const matchedTokens=tokenHits(bytes,tokens);
          if(matchedTokens)matches.push({index:position,route:item.route,status:item.status,surface,matchedTokens});
        }
        if(inbound)index.push({id:item.requestId,method:inbound.method,browser:item.browser,
          route:item.route,status:item.status,complete:!incomplete,bodyBytes:body.length,bodySha256:digest(body),headersSha256:digest(item.headers)});
      }
      const missing=[...requests.values()].filter(item=>item.responses===0).length;
      const duplicate=[...requests.values()].filter(item=>item.responses>1).length;
      const browserCrosscheck=Object.fromEntries(Object.entries(browserIds).map(([browser,ids])=>[browser,{
        observed:ids.size,unmatched:[...ids].filter(id=>requests.get(id)?.browser!==browser).length+browserFaults[browser],
        gatewayOnly:index.filter(row=>row.browser===browser&&!ids.has(row.id))
          .map(({id,route,status})=>({id,route,status})),
      }]));
      return {requests:requests.size,responses:responses.length,browsers,bytesScanned:size,interrupted,
        missing,duplicate,uncorrelated,unreadable,pendingResponses:active,safariPdfDenials,matches,index,browserCrosscheck,
        gatewayErrors};
    }finally{responses.length=0;requests.clear();}
  }
  async function scanAfterStop(tokens){
    if(finished||tokens.size===0)return;
    const workerResponses=await scan(tokens,{settle:false});
    return {completed:false,tokensChecked:tokens.size,workerResponses};
  }
  return {request,response,browserObserved,gatewayFault,scan,scanAfterStop};
}
