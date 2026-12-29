import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir}from 'node:os';
import {join}from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync}from 'node:sqlite';
import sharp from 'sharp';
import {imagePolicy}from '../../lib/assets/image-policy.node.mjs';
import {derivativeStore,visitor}from '../../lib/assets/derivatives.node.mjs';
import {maxFiles,pngLimit}from '../../lib/assets/contract.ts';

// Local fixture uses real image transformation, permission store and two HTTP origins.
// There is no route for listing another account, submitting image bytes or uploading.
const root=mkdtempSync(join(tmpdir(),'ecv-visitor-')),site=randomUUID();
const policy=imagePolicy(join(root,'permissions.db')),stored=derivativeStore(join(root,'variants.db'));
const db=new DatabaseSync(join(root,'workspace.db'));
db.exec('CREATE TABLE assets(id TEXT PRIMARY KEY,original BLOB); CREATE TABLE releases(rev INTEGER PRIMARY KEY,document TEXT);');
const dbRead=db.prepare('select document from releases order by rev desc limit 1');
const published=()=>JSON.parse(dbRead.get()?.document??'{"rev":0,"items":[]}');
const publicView=visitor(policy,stored,site,async()=>published().rev);
let list=[{key:'avatar',title:'头像'},...Array.from({length:16},(_,i)=>({key:'project:'+randomUUID(),title:'项目 '+(i+1)}))];
const history=[];let revision=0,serial=0;
const choice=(item,decision=null)=>policy.apply('owner-choice',{site,slot:item.key,revision,current:item.asset??null,decision});
async function sample(item){
 if(serial>=maxFiles)throw Error('CAPACITY');
 const id=randomUUID(),index=++serial;
 const svg='<svg width="360" height="224" xmlns="http://www.w3.org/2000/svg"><rect width="360" height="224" fill="hsl('+((index*31+110)%360)+',32%,38%)"/><circle cx="128" cy="127" r="95" fill="#eeda94"/><path d="M0 195 L106 '+(22+index*2)+' L208 198 L277 89 L360 164 V224 H0Z" fill="#164a3c"/></svg>';
 const png=await sharp(Buffer.from(svg)).png().toBuffer();
 if(png.length>pngLimit)throw Error('CAPACITY');
 await stored.prepare(site,id,png,createHash('sha256').update(png).digest('hex'));
 db.prepare('INSERT INTO assets VALUES(?,?)').run(id,png);
 item.asset=id;revision++;choice(item);
}
for(const item of list)await sample(item);
function record(){
 const refs=Object.fromEntries(list.filter(x=>x.asset).map(x=>[x.key,x.asset]));
 const requestId=randomUUID(),version=published().rev;
 policy.apply('prepare',{site,refs,requestId,version});
 const next={rev:version+1,items:structuredClone(list)};
 db.prepare('INSERT INTO releases VALUES(?,?)').run(next.rev,JSON.stringify(next));
 policy.apply('commit',{site,action:'publish',refs,receipt:{changed:true,requestId,site_id:site,pointer:{revision:next.rev}}});
 history.push(next.items);
}
async function change({op,key,title,stamp}){
 if(stamp!==revision)throw Error('STALE');
 const i=list.findIndex(x=>x.key===key),item=list[i];
 if(!item)throw Error('NO_SLOT');
 switch(op){
  case 'grant':choice(item,true);break;
  case 'revoke':choice(item,false);break;
  case 'allOff':
   for(const k of new Set([...list,...published().items].map(x=>x.key)))choice(list.find(x=>x.key===k)??{key:k},false);
   break;
  case 'replace':await sample(item);break;
  case 'publish':record();break;
  case 'restore':
   if(!history.length)throw Error('HISTORY');
   policy.apply('restore',{site});list=structuredClone(history[0]);break;
  case 'add':{
   if(list.length>128)throw Error('CAPACITY');
   const slot={key:'project:'+randomUUID(),title:'新增项目 '+(serial+1)};
   await sample(slot);list.push(slot);break;
  }
  case 'rename':
   if(i===0||typeof title!=='string'||!title.trim()||title.length>80)throw Error('TITLE');
   item.title=title.trim();break;
  case 'up':if(i<2)throw Error('ORDER');list.splice(i-1,0,...list.splice(i,1));break;
  case 'delete':if(!i)throw Error('AVATAR');choice(item,false);list.splice(i,1);break;
  default:throw Error('ACTION');
 }
 revision++;
}
const origins=[],servers=[];
let queue=Promise.resolve();
function send(res,status,type,body=''){res.writeHead(status,{'Content-Type':type,'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'"});res.end(body)}
async function handle(i,req,res){
 const type='application/json';
 if('http://'+req.headers.host!==origins[i])return send(res,404,type);
 if(req.url==='/'&&req.method==='GET')return send(res,200,'text/html;charset=utf-8',readFileSync(new URL('./view.html',import.meta.url),'utf8').replace('SIDE',String(i)));
 if(i===1){
  if(req.url==='/list'&&req.method==='GET'){
   const links=await publicView.links();const {items,rev}=published();
   return send(res,200,type,JSON.stringify({rev,items:items.filter(x=>links[x.key]).map(x=>({title:x.title,url:links[x.key]}))}));
  }
  const r=await publicView.serve(new Request(origins[1]+req.url,{method:req.method}));
  return send(res,r.status,'image/png',Buffer.from(await r.arrayBuffer()));
 }
 if(req.method==='GET'&&req.url==='/list'){
  await queue;
  return send(res,200,type,JSON.stringify({rev:published().rev,stamp:revision,other:origins[1],items:list.map(x=>{const state=choice(x);return {key:x.key,title:x.title,url:'/private/'+x.asset,granted:!!state.granted,visible:!!state.visible,older:!!state.visible&&state.visible!==x.asset}})}));
 }
 if(req.method==='GET'&&req.url.startsWith('/private/')){
  const id=req.url.slice(9);
  if(!list.some(x=>x.asset===id))return send(res,404,type);
  return send(res,200,'image/png',db.prepare('SELECT original FROM assets WHERE id=?').get(id).original);
 }
 if(req.method!=='POST'||req.url!=='/change'||req.headers.origin!==origins[0]||req.headers['content-type']!=='application/json')return send(res,403,type);
 let raw='';for await(const x of req){raw+=x;if(raw.length>1000)return send(res,413,type);}
 const data=JSON.parse(raw);
 const task=queue.then(()=>change(data));
 queue=task.then(()=>send(res,200,type,'{}'),e=>{console.error('change:',e.message);send(res,409,type,JSON.stringify({reason:e.message}));});
 await queue;
}
try{
 for(const i of [0,1]){
  const server=createServer((req,res)=>handle(i,req,res).catch(e=>{console.error('lab request',e.name);if(!res.headersSent)send(res,503,'text/plain');else res.destroy();}));
  await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
  origins.push('http://127.0.0.1:'+server.address().port);servers.push(server);
 }
 console.log('私人管理',origins[0]+'/','访客',origins[1]+'/','回车关闭');
 const rl=createInterface({input:process.stdin,terminal:false});await new Promise(ok=>{rl.on('line',()=>rl.close());rl.once('close',ok)});
}finally{
 await Promise.all(servers.map(s=>new Promise(ok=>s.close(ok))));await queue;
 db.close();stored.close();policy.close();rmSync(root,{recursive:true});
}
