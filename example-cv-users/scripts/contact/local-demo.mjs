import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {install,rollback}from './install.mjs';
import assert from 'node:assert/strict';
const guarded=text=>"SET ecv.contact_review='isolated-v1';\n"+text;
export async function run({db,mf,owner,org,change}){
 assert.equal(process.env.ECV_CONTACT_TEST,'pg');
 await db.sql(guarded(install()));
 await change(owner,'saveJob',{org,title:'分析助理',revision:0,spec:{skills:['sql'],cities:[],roles:[],years:null,type:[]}});
 const version=execFileSync('git',['rev-parse','--short=10','HEAD'],{encoding:'utf8'}).trim();
 const root=process.env.ECV_LOCAL_UI,hosts=[],servers=[];
 const asset={};
 for(const ext of ['js','css'])asset['/contact.'+ext]=readFileSync(join(root,'contact.'+ext));
 try{
 for(const i of [0,1]){
  const person=i===1;
  let actor,login,rotated=false;
  const server=createServer(async(req,res)=>{
   res.setHeader('Cache-Control','private, no-store');
   res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
   const send=(code,body='{}',type='application/json')=>{
    res.writeHead(code,{'Content-Type':type+';charset=utf-8'});res.end(body);
   };
   try{
    if(!hosts[i]||'http://'+req.headers.host!==hosts[i])return send(403);
    const active=!!(actor&&login&&req.headers.cookie?.split('; ').includes(login));
    if(req.method==='GET'&&Object.hasOwn(asset,req.url))return send(200,asset[req.url],req.url.endsWith('.js')?'text/javascript':'text/css');
    if(req.method==='GET'&&req.url==='/')return send(200,`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Example CV · 双确认</title><link rel="stylesheet" href="/contact.css"><div id="lab" data-logged="${active?'yes':'no'}" data-other="${hosts[1-i]}/" data-scope="${active?actor.scope:''}" data-org="${org}" data-version="${version}" data-side="${person?'person':'employer'}"></div><script src="/contact.js"></script>`,'text/html');
    if(req.method!=='POST'||req.headers.origin!==hosts[i]||req.headers['content-type']!=='application/json')return send(403);
    let body='';for await(const part of req){body+=part;if(body.length>16384)return send(413);}
    const x=JSON.parse(body);
    if(req.url==='/demo'&&x.action==='login'){
     actor=await mf.session(person?(rotated?'rotated-person':'native-person'):'native-business',false);
     login='role'+i+'='+randomUUID();res.setHeader('Set-Cookie',login+'; HttpOnly; Path=/; SameSite=Strict');return send(200);
    }
    if(!active)return send(401);
    if(req.url==='/demo'){
     if(x.action==='logout'){
      const result=await actor.visit('/api/account/logout',{});
      actor=null;login=null;
      res.setHeader('Set-Cookie','role'+i+'=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0');
      if(!result.ok)return send(result.status);
      return send(200);
     }
     if(person&&x.action==='rotate'){
      // This fixture never accepts a caller-provided address or account.
      const before=rotated?'rotated-person':'native-person',after=rotated?'native-person':'rotated-person';
      const changed=await db.sql(`UPDATE auth.users SET email='night-${after}@example.invalid'
       WHERE email='night-${before}@example.invalid' AND email_confirmed_at IS NOT NULL RETURNING 1`,true);
      assert.equal(changed,'1');rotated=!rotated;
      return send(200);
     }
     if(x.action==='timeout'){
      await db.sql("UPDATE cv_contact_candidate.exchange SET visible_until=CASE WHEN state='shared' THEN clock_timestamp()-interval '1 second' END,deadline=clock_timestamp()-interval '1 second' WHERE state IN ('waiting','agreed','chosen','confirming','shared')");
      return send(200);
     }
     return send(400);
    }
    if(!['/api/recruitment','/api/contact-exchange'].includes(req.url))return send(404);
    if(req.headers['x-workspace-draft-scope']!==actor.scope)return send(409);
    const out=await actor.visit(req.url,x);
    return send(out.status,Buffer.from(await out.arrayBuffer()));
   }catch(error){console.error('Isolated demo handler error',error.name);return send(503);}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  servers.push(server);hosts.push('http://127.0.0.1:'+server.address().port);
 }
 console.log('企业端',hosts[0]+'/','个人端',hosts[1]+'/','P439',version,'按回车结束');
 const rl=createInterface({input:process.stdin,terminal:false});
 await new Promise(done=>{rl.once('line',()=>rl.close());rl.once('close',done);});
 }finally{
  await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))));
  await db.sql(guarded(rollback()));
 }
}
