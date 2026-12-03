import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {readFileSync} from 'node:fs';
import {sendJ7NativeHttps,probeJ7TargetTls} from '../../scripts/j7/provider-https.mjs';
assert.equal(process.version,'v24.22.1');
const cert=(name)=>readFileSync(process.argv[2]+'/'+name);
const host='127.0.0.1', authority='api.openai.com:443';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const listen=s=>new Promise((res,rej)=>s.once('error',rej).listen(0,host,res));
const close=s=>new Promise(res=>s.listening?s.close(res):res());
for (const kind of ['probe','sender','wrong-cert','untrusted','denied','cancel-connect','cancel-tls','deadline']){
  const events=[], sockets=new Set(),ctrl=new AbortController();
  let calls=0,appRequests=0,appBytes=0,dials=0,ackTimer;
  const watch=s=>{sockets.add(s);s.on('error',()=>{});s.once('close',()=>sockets.delete(s));return s;};
  const target=https.createServer({key:cert('k'),cert:cert(kind==='wrong-cert'?'wrong':kind==='untrusted'?'foreign':'right')},(req,res)=>{
    appRequests++;assert.equal(req.headers['x-j7-fixture'],'synthetic');res.end('{"ok":true}');
  });
  target.on('connection',watch);
  target.on('secureConnection',s=>s.on('data',b=>{appBytes+=b.length;}));
  const proxy=http.createServer();
  proxy.on('connection',socket=>{dials++;watch(socket);});
  proxy.on('connect',(req,s,head)=>{
    calls++;
    assert.equal(req.url,authority);assert.equal(head.length,0);
    assert.deepEqual(Object.keys(req.headers).sort(),['connection','host']);
    if(kind==='cancel-connect'){ctrl.abort();return;}
    if(kind==='denied'){s.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
    if(kind==='deadline'){ackTimer=setTimeout(()=>s.write('HTTP/1.1 200 OK\r\n\r\n'),2200);return;}
    s.write('HTTP/1.1 200 OK\r\n\r\n');
    if(kind==='cancel-tls'){s.once('data',data=>{assert.equal(data[0],22);ctrl.abort();});return;}
    const up=watch(net.connect(target.address().port,host));up.pipe(s).pipe(up);
  });
  await listen(target);await listen(proxy);
  const proxyPort=proxy.address().port;
  const start=performance.now();
  try{
    const observe=(kind,detail)=>events.push({kind,detail});
    if(kind==='sender'){
      const r=await sendJ7NativeHttps(new URL('https://api.openai.com/'),{method:'GET',headers:{'x-j7-fixture':'synthetic'},redirect:'error',signal:ctrl.signal,observe,proxyPort});
      assert.deepEqual(await r.json(),{ok:true});assert.equal(appRequests,1);
    }else if(kind==='probe'){
      const r=await probeJ7TargetTls(proxyPort,ctrl.signal,observe);assert.equal(r.servername,'api.openai.com');assert.equal(r.authorized,true);assert.equal(r.applicationBytesWritten,0);assert.match(r.peerCertificateSHA256,/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    }else{
      const match={'wrong-cert':'ERR_TLS_CERT_ALTNAME_INVALID',untrusted:'DEPTH_ZERO_SELF_SIGNED_CERT',denied:'J7_PROXY_CONNECT_DENIED','cancel-connect':'AbortError','cancel-tls':'AbortError',deadline:'TimeoutError'}[kind];
      await assert.rejects(probeJ7TargetTls(proxyPort,ctrl.signal,observe),e=>[e.code,e.name,e.message,e.cause?.name].includes(match));
    }
    const ms=Math.round(performance.now()-start);
    if(kind==='deadline')assert.ok(ms>=19500&&ms<21400,'shared 20s limit with delayed CONNECT');
    assert.equal(dials,1);assert.equal(calls,1);
    if(kind!=='sender'){assert.equal(appRequests,0);assert.equal(appBytes,0);}
    if(kind==='probe'||kind==='sender')assert.ok(events.findIndex(e=>e.kind==='proxy-connect-response')<events.findIndex(e=>e.kind==='tls-verified'));
    for(let i=0;i<40&&sockets.size;i++)await delay(10);
    // Half-open tunnel fixtures explicitly finish their server half after client teardown.
    console.log(JSON.stringify({kind,ms,dials,connects:calls,appRequests,appBytes,events}));
  }finally{
    clearTimeout(ackTimer);const done=Promise.all([close(proxy),close(target)]);for(const s of sockets)s.destroy();await done;
    for(let i=0;i<40&&sockets.size;i++)await delay(10);
    assert.equal(sockets.size,0);assert.ok(!proxy.listening&&!target.listening);
  }
}
console.log('FIXTURES_CLOSED');
