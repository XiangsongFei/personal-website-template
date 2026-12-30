// Standalone synthetic lab only. No application bindings or model client.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {replayAdapter} from '../../lib/recruitment-review/baseline.mjs';
import {sourceDrafts} from '../../lib/recruitment-review/source-draft.node.mjs';
import {draftService} from '../../lib/recruitment-review/drafts.node.mjs';
import {usageBook} from '../../lib/recruitment-review/usage.node.mjs';
import {authority} from './inputs.mjs';
import {groupJob} from '../../lib/recruitment-ai/lanes.mjs';
const [html,store]=process.argv.slice(2);
const page=readFileSync(html,'utf8').replace("connect-src 'none'","connect-src 'self'").replace('<body>','<body data-material-server="synthetic">');
const records=JSON.parse(page.split('id="records">')[1].split('</script>')[0]);
if(records.length!==16||!store.endsWith('.demo.sqlite'))throw Error('DEMO_REQUIRED');
const adapter=replayAdapter(records);
import {AsyncLocalStorage} from 'node:async_hooks';
const scope=new AsyncLocalStorage();
const membership=()=>{const current=scope.getStore();return current&&sessions.get(current.token)===current.actor?{...authority.membership(),actor:current.actor,role:'owner',organization:'synthetic-lab',stages:[9]}:null;};
const auth={...authority,membership};
const custom=sourceDrafts(store,auth);
const drafts=draftService(store,auth,adapter);
const meter=usageBook(store,{membership,receipt:async key=>({...key,id:'sim-'+key.request,final:true,state:'completed',amount:12})});
const sessions=new Map();
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Frame-Options','DENY');
 const end=(code,value)=>{res.setHeader('Content-Type','application/json');res.writeHead(code);res.end(JSON.stringify(value));};
 if(req.headers.host!==base.host)return end(403,'HOST');
 if(req.method==='GET'&&req.url==='/'){
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(page);return;
 }
 if(req.method!=='POST'||req.url!=='/demo'||req.headers.origin!==base.origin||req.headers['content-type']!=='application/json')return end(404,'CLOSED');
 try{
  let body='';req.setEncoding('utf8');
  for await(const chunk of req){body+=chunk;if(body.length>32000)throw Error('LIMIT');}
  const cmd=JSON.parse(body),token=req.headers.cookie?.match(/(?:^|; )materialDemo=([a-f0-9-]+)/u)?.[1];
  if(cmd.action==='login'){
   if(!['demo-1','demo-2'].includes(cmd.actor))return end(400,'ACCOUNT');
   if(token)sessions.delete(token);
   const id=randomUUID();sessions.set(id,cmd.actor);
   res.setHeader('Set-Cookie','materialDemo='+id+'; HttpOnly; SameSite=Strict; Path=/');
   return end(200,true);
  }
  if(!sessions.has(token))return end(401,'SIGNED_OUT');
  if(cmd.action==='logout'){sessions.delete(token);return end(200,true);}
  const actor=sessions.get(token);
  if(cmd.actor!==actor&&cmd.action!=='read')return end(409,'STALE');
  // Request-scoped authority, including during asynchronous receipt lookups.
  const result=await scope.run({actor,token},async()=>{
   if(cmd.action==='read'){
    const row=drafts.read(cmd);
    const job=auth.resolve(membership().org,cmd.job);
    const text=job.rows.filter(r=>r.scope==='job').map(r=>r.text).join('\n');
    let lanes=null;
    if(text){
     try{lanes=groupJob(auth,text,job.language,job.revision);}
     catch(error){
      if(!['CHECK_JOB','INVALID_JOB','TOO_MANY_ITEMS','CONTEXT','SOURCE'].includes(error.message))throw error;
      lanes={error:error.message};
     }
    }
    meter.open('demo',100,6000);
    return {actor,row,lanes,usage:meter.report('demo')};
   }
   if(cmd.action==='work')return custom.read();
   if(cmd.action==='inspect')return custom.inspect(cmd);
   if(cmd.action==='store')return custom.save(cmd);
   if(cmd.action==='save')return drafts.save(cmd);
   if(cmd.action==='simulate'){
    const row=auth.resolve(membership().org,cmd.job);
    if(!row||row.revision!==cmd.revision)throw Error('STALE');
    meter.reserve({batch:'demo',request:cmd.request,task:row.task,version:row.revision,content:JSON.stringify(row.rows),hold:60});
    if(cmd.interrupted)meter.unknown('demo',cmd.request);
    else await meter.reconcile('demo',cmd.request);
    return meter.report('demo');
   }
   throw Error('UNKNOWN');
  });
  end(200,result);
 }catch(error){
  const code=['STALE','DENIED','WITHDRAWN','LIMIT','HOLD','REQUEST_CONFLICT','CONFIRM','CONFIRM_EACH','NO_RECORD'].includes(error.message)?error.message:'INVALID';
  if(code==='INVALID')console.error('Local demo command failed',error.name);
  end(409,code);
 }
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base=new URL('http://127.0.0.1:'+server.address().port);
console.log(base.href);
function stop(){server.close(()=>{custom.close();drafts.close();meter.close();});}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
