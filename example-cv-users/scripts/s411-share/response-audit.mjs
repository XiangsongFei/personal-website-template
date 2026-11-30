import assert from 'node:assert/strict';
import {Transform} from 'node:stream';

// Retain the bytes only in memory until the browser-generated tokens are
// known. The audit result contains route labels and counts, never the bytes.
export function createShareResponseAudit({byteLimit=128*1024*1024}={}){
  const responses=[];
  let size=0,overflow=false,encoded=0,active=0,finished=false;
  function keep(bytes){
    size+=bytes.length;
    if(size>byteLimit)overflow=true;
    return overflow?null:bytes;
  }
  function response({route,status,headers,browser,hasBody}){
    if(finished)return;
    const encoding=headers['content-encoding'];
    if(hasBody&&encoding&&encoding!=='identity')encoded++;
    const item={route,status,browser,noStore:/\bno-store\b/.test(headers['cache-control']??''),
      headers:keep(Buffer.from(JSON.stringify(headers))),chunks:[],complete:!hasBody};
    responses.push(item);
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
  function scan(tokens){
    assert.equal(finished,false);
    assert.ok(tokens.size>0,'Response audit requires the actual test tokens');
    finished=true;
    try{
      assert.equal(active,0,'Response audit requires all response streams to settle');
      assert.equal(overflow,false,'Response audit exceeded its in-memory limit');
      assert.equal(encoded,0,'Encoded response bodies require a decoded audit');
      const matches=[];
      const browsers={chrome:0,safari:0,other:0};
      const safariPdfDenials={responses:0,completeEmptyNoStore:0};
      let interrupted=0;
      for(const [index,item] of responses.entries()){
        browsers[item.browser]++;
        if(!item.complete)interrupted++;
        const body=Buffer.concat(item.chunks);
        if(item.browser==='safari'&&item.route==='recipient_pdf'&&item.status===410){
          safariPdfDenials.responses++;
          if(item.complete&&body.length===0&&item.noStore)safariPdfDenials.completeEmptyNoStore++;
        }
        for(const [surface,bytes] of [['headers',item.headers],['body',body]]){
          const matchedTokens=[...tokens].filter(token=>bytes.includes(token)).length;
          if(matchedTokens)matches.push({index,route:item.route,status:item.status,surface,matchedTokens});
        }
      }
      return {responses:responses.length,browsers,bytesScanned:size,interrupted,safariPdfDenials,matches};
    }finally{responses.length=0;}
  }
  return {response,scan};
}
