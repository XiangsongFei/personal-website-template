// Internal service, never a public fetch handler. A database file is supplied by the host.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(x);
const allowed=x=>x==='avatar'||(typeof x==='string'&&x.startsWith('project:')&&id(x.slice(8)));
function requireValue(ok){if(!ok)throw Error('POLICY_CONFLICT');}
export function imagePolicy(filename,guard){
 const db=new DatabaseSync(filename);
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS sites(site TEXT PRIMARY KEY,state TEXT NOT NULL);`);
 const fence=guard?.(db);
 function withSite(site,work){
  requireValue(id(site));
  db.exec('BEGIN IMMEDIATE');
  try{
   const previous=db.prepare('select state from sites where site=?').get(site);
   fence?.verify(site,previous?.state);
   const s=previous?JSON.parse(previous.state):{version:0,revision:0,grants:{},live:{},pending:{}};
   const result=work(s);
   db.prepare('INSERT INTO sites VALUES(?,?) ON CONFLICT(site) DO UPDATE SET state=excluded.state').run(site,JSON.stringify(s));
   fence?.advance(site,JSON.stringify(s));
   db.exec('COMMIT');return result;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function apply(op,p){
  return withSite(p.site,s=>{
   if(op==='owner-choice'){
    const {slot,revision,current,decision}=p;
    requireValue(allowed(slot)&&Number.isSafeInteger(revision)&&revision>=s.revision&&
      (current===null||id(current))&&(decision===null||typeof decision==='boolean'));
    s.revision=revision;
    if(s.grants[slot]?.asset!==current)delete s.grants[slot];
    // Observing an uncommitted private replacement must not revoke an existing publication.
    if(decision===true){
     requireValue(id(current));
     s.grants[slot]??={asset:current,consent:randomUUID()};
    }
    if(decision===false){delete s.grants[slot];delete s.live[slot];}
    return {granted:s.grants[slot]?.asset,visible:s.live[slot]?.asset};
   }
   if(op==='restore'){s.grants={};s.live={};s.pending={};return {};}
   if(op==='reference'){
    requireValue(allowed(p.slot)&&Number.isSafeInteger(p.revision));
    if(p.revision>=s.revision&&s.grants[p.slot]?.asset!==p.current)delete s.grants[p.slot];
    if(p.revision>=s.revision&&s.live[p.slot]?.asset!==p.current)delete s.live[p.slot];
    s.revision=Math.max(s.revision,p.revision);return {};
   }
   if(op==='prepare'){
    requireValue(id(p.requestId)&&Number.isSafeInteger(p.version)&&p.version>=s.version);
    if(s.pending[p.requestId])return {};
    for(const [k,t]of Object.entries(s.pending))if(t.version<p.version||t.expires<Date.now())delete s.pending[k];
    requireValue(Object.keys(s.pending).length<32);
    const entries={};
    for(const [slot,g]of Object.entries(s.grants)){
     if(p.refs[slot]===g.asset)entries[slot]=g;
     else delete s.grants[slot];
    }
    s.pending[p.requestId]={entries,version:p.version,expires:Date.now()+1200000};
    return {};
   }
   if(op==='commit'){
    const {receipt,action}=p,rev=receipt?.pointer?.revision;
    requireValue(receipt?.site_id===p.site&&id(receipt.requestId)&&Number.isSafeInteger(rev)&&rev>=0&&
     ['publish','withdraw'].includes(action)&&typeof receipt.changed==='boolean');
    const pending=s.pending[receipt.requestId];delete s.pending[receipt.requestId];
    if(!receipt.changed||rev<=s.version)return {};
    s.version=rev;s.snapshot=receipt.pointer.snapshotId??null;s.live={};
    if(action==='withdraw'){s.grants={};s.pending={};return {};}
    if(!pending||pending.version+1!==rev||pending.expires<Date.now())return {};
    for(const [slot,g]of Object.entries(pending.entries)){
     if(s.grants[slot]?.consent===g.consent&&p.refs[slot]===g.asset)s.live[slot]={asset:g.asset,version:rev,handle:randomUUID()};
    }
    return {};
   }
   throw Error('INVALID_EVENT');
  });
 }
 // Visitor reads require the live published pointer, a fresh permission and a
 // derivative-only store. The private original identifier never goes in a URL.
 function projected(site,version,snapshot){
  requireValue(id(site));
  const row=db.prepare('SELECT state FROM sites WHERE site=?').get(site);
  if(!row||fence&&!fence.current(site,row.state))return {};
  const s=JSON.parse(row.state);
  if(s.version!==version||snapshot!==undefined&&s.snapshot!==snapshot)return {};
  return Object.fromEntries(Object.entries(s.live).map(([k,v])=>[k,v.handle]));
 }
 async function serve(site,slot,handle,{published,derivative,tier}){
  const closed=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  if(!id(site)||!allowed(slot)||!id(handle))return closed();
  const rev=await published(site);
  if(projected(site,rev)[slot]!==handle)return closed();
  const state=JSON.parse(db.prepare('SELECT state FROM sites WHERE site=?').get(site).state);
  const asset=state.live[slot]?.asset;
  if(!asset||state.live[slot].handle!==handle)return closed();
  if(tier!==undefined&&tier!=='thumb'&&tier!=='detail')return closed();
  const stillCurrent=async()=>await published(site)===rev&&projected(site,rev)[slot]===handle;
  const data=await derivative({site,asset,version:rev,slot,...(tier?{tier,grant:handle,stillCurrent}:{})});
  if(tier){
   if(!(data instanceof Uint8Array)||data.length<16||data.length>(tier==='thumb'?204800:1572864)||
     Buffer.from(data.subarray(0,4)).toString('ascii')!=='RIFF'||Buffer.from(data.subarray(8,12)).toString('ascii')!=='WEBP')return closed();
   if(await published(site)!==rev||projected(site,rev)[slot]!==handle)return closed();
   return new Response(data,{headers:{'content-type':'image/webp','cache-control':'private, no-store','cdn-cache-control':'no-store',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff','x-robots-tag':'noindex'}});
  }
  if(!(data instanceof Uint8Array)||data.length<8||data.length>65536||!Buffer.from(data.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))return closed();
  if(await published(site)!==rev||projected(site,rev)[slot]!==handle)return closed();
  return new Response(data,{headers:{'content-type':'image/png','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
 }
 async function fetch(request){
  const url=new URL(request.url);
  if(request.method!=='POST'||url.origin!=='https://media.internal'||url.search)return new Response(null,{status:404});
  try{return Response.json(apply(url.pathname.slice(1),await request.json()));}
  catch(error){if(error.message==='POLICY_CONFLICT')return new Response(null,{status:409});throw error;}
 }
 return {fetch,apply,projected,serve,close:()=>db.close()};
}
