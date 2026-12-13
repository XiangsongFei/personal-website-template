import {digest} from '../../j2/directory.mjs';
import {literal} from '../../j1-a/sql.mjs';
import {bindJ6NativeReleaseWrites} from '../../j6/native-release-writes.mjs';
import {bindJ6NativeImageReader} from '../../j6/native-image-reader.mjs';
import {j6aSceneId,j6aSourceInputs,j6CatalogFence,j6NativeTarget} from '../../j6/native-target.mjs';
import {bindJ6ReleaseOwnerReads} from '../../j6/native-release-reads.mjs';
import {readReleaseCall,readReleaseReply} from '../../../lib/publication/owner-site-release-contract.ts';
import {beforeRelease} from './admission.mjs';
import {label,requireScope,validId} from './window.mjs';
import {nativeOwners} from './native.mjs';

// Read back the original J6 activation. This never activates the pair or
// invents a provider ID. The local gate is registered separately per host.
export async function nativeMappings(pair,{identity,observe}){
  pair.live();
  const run=pair.target;
  const rows=JSON.parse(await observe(`BEGIN READ ONLY;
    ${j6CatalogFence({run,identity})}
    SELECT json_agg(json_build_object('siteId',d.site_id,'domainId',d.id,
      'hostname',d.hostname_normalized,'ownerId',s.owner_auth_user_id,
      'verifiedAt',to_char(d.verified_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'ready',d.kind='test' AND d.is_primary AND s.status='active' AND s.deleted_at IS NULL
        AND d.verified_at<=statement_timestamp()
        AND d.verified_at>=to_timestamp(${literal(String(pair.from))}::bigint/1000.0)))
    FROM site_data.site_domains d JOIN site_data.sites s ON s.id=d.site_id WHERE d.state='active';
    ROLLBACK;`));
  requireScope(Array.isArray(rows)&&rows.length===2&&rows[0].domainId!==rows[1].domainId);
  const sites=pair.sites.map(site=>{
    const row=rows.find(r=>r.siteId===site.siteId);
    requireScope(row?.ready===true&&row.ownerId===site.ownerId&&row.hostname===site.hostname&&validId(row.domainId)&&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(row.verifiedAt)&&Date.parse(row.verifiedAt)>=pair.from&&
      Date.parse(row.verifiedAt)<=Date.now());
    const bindingId=label(JSON.stringify([identity,run,pair.windowId,site.siteId,row.domainId,site.hostname,row.verifiedAt]));
    return Object.freeze({...site,domainId:row.domainId,bindingId,verifiedAt:row.verifiedAt});
  });
  function select(id){pair.select(id);return sites.find(s=>s.siteId===id);}
  pair.live();
  return Object.freeze({...pair,sites:Object.freeze(sites),select,
    generation(id){
      const {bindingId,verifiedAt}=select(id);
      return {siteId:id,bindingId,verifiedAt,enabled:true};
    },
    registration(id){
      const {siteId,ownerId,domainId,hostname,bindingId,verifiedAt}=select(id);
      return {run,windowId:pair.windowId,workerVersion:pair.workerVersion,siteId,ownerId,domainId,hostname,bindingId,verifiedAt};
    },
  });
}

const endpoint='https://users.j6-owner-release.example.invalid/rpc/j6_owner_release';
const error=(status,code)=>Response.json({code},{status,headers:{'Cache-Control':'no-store'}});

// USERS_J6_OWNER_RPC. Keep the stock command allowlist, socket pin, commit
// reconciliation, and original-key-only recovery on an unknown dispatch.
export function nativeRelease(scope,{qualification,jwk,plan,readAdmission,journal,take,record,observeRelease}){
  scope.live();
  const {owners,principal}=nativeOwners(scope,qualification,jwk);
  const common={run:scope.target,socketPath:qualification.socketPath,owners,jwk,take};
  const reads=bindJ6ReleaseOwnerReads(common);
  const commands=new Map();
  requireScope(Array.isArray(plan)&&plan.length===2);
  for(const {siteId,command} of plan){
    requireScope(scope.select(siteId).slot===1);
    readReleaseCall({target:siteId,view_key:'submit',command});
    requireScope(command.requestId===j6aSceneId(scope.target,'release/'+command.action)&&
      command.publicationRevision===(command.action==='publish'?0:1)&&!commands.has(command.requestId));
    commands.set(command.requestId,Object.freeze({target:siteId,view_key:'submit',command:Object.freeze({...command})}));
  }
  requireScope([take,record,observeRelease,readAdmission,journal.begin,journal.enabled,journal.confirm,journal.preflight].every(fn=>typeof fn==='function'));
  let active;
  async function gate(who,body,signal){
    const site=scope.select(body.target);
    requireScope(who.uid===site.ownerId&&who.session_id===site.sid);
    await beforeRelease(scope,who,body,async(q,s)=>{
      const row=await readAdmission(q,s);
      requireScope(row.grantId===site.grantId);
      return row;
    },signal);
    if(body.view_key==='submit'&&body.command.action==='publish')requireScope(await journal.enabled(site.siteId));
    signal.throwIfAborted();
    scope.live();
  }
  const writes=bindJ6NativeReleaseWrites({...common,plan,async reconcile(event,receipt){
    const command=commands.get(event.requestId);
    const observed=await observeRelease(command,active.signal);
    requireScope(validId(observed.eventId)&&digest(observed.receipt)===digest(receipt));
    active.observed=observed;
    return true;
  },async record(event){
    const {sid,...entry}=event;
    await record({...entry,sessionDigest:label(sid)});
    if(event.state==='dispatching'){
      const body=commands.get(event.requestId);
      requireScope(body.target===event.siteId&&active?.key===event.requestId);
      await journal.begin(body);
      await gate(active.who,body,active.signal);
    }
  }});
  async function ownerReads(request){
    if(!['https://users.draft.example.invalid/rpc/get_my_site',
      'https://users.appearance.example.invalid/rpc/j5_owner_site_version'].includes(request.url))return error(403,'42501');
    const who=principal(request);
    await gate(who,{target:who.siteId,view_key:'status',command:null},request.signal);
    return reads(request);
  }
  return Object.freeze({ownerReads,pending:writes.pending,freeze:writes.freeze,async fetch(request){
    if(request.url!==endpoint||request.method!=='POST'||request.headers.get('content-type')!=='application/json')
      return error(403,'42501');
    if(active)return error(503,'COMMIT_UNKNOWN');
    const token={signal:request.signal};
    active=token;
    try{
      token.who=principal(request);
      const chunks=[];
      let total=0;
      for await(const part of request.clone().body){
        total+=part.length;
        if(total>4096)return error(400,'22023');
        chunks.push(part);
      }
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
      const body=JSON.parse(raw);
      if(JSON.stringify(body)!==raw)return error(400,'22023');
      const call=readReleaseCall(body);
      token.key=call.command?.requestId;
      await gate(token.who,body,token.signal);
      if(call.view!=='status'){
        const approved=commands.get(token.key);
        requireScope(approved?.target===call.target&&digest(approved.command)===digest(call.command));
        if(call.view==='submit')await journal.preflight(body);
      }
      const reply=await (call.view==='status'?reads(request):writes.fetch(request));
      if(reply.status!==200)return reply;
      const result=readReleaseReply(await reply.json(),call,false);
      if(call.view==='status'&&result.verifiedOrigin!==null){
        requireScope(result.verifiedOrigin==='https://'+scope.select(call.target).hostname);
        if(!await journal.enabled(call.target))result.verifiedOrigin=null;
      }
      if(call.view==='receipt'&&result.state==='confirmed')await journal.confirm(body,result,token.observed);
      return Response.json(result,{headers:{'Cache-Control':'no-store'}});
    }catch(cause){
      if(cause.message==='PILOT_SCOPE_UNAVAILABLE')return error(403,'42501');
      return error(503,'COMMIT_UNKNOWN');
    }finally{active=undefined;}
  }});
}

// Both isolated Worker bindings must be installed together. The observer
// uses the original anonymous reader separately to obtain the sealing input.
export function nativeVisitors(scope,{anonymous,journal,stock,qualification,jwk,take,record}){
  const run=scope.target;
  const reader=qualification.mediaReader;
  requireScope(reader.uid===j6aSourceInputs(run).accounts['media-reader'].uid&&jwk.kid===run+'-source'&&
    stock.origin==='http://127.0.0.1:'+j6NativeTarget(run).storagePort);
  const readImage=bindJ6NativeImageReader({run,reader,socketPath:qualification.socketPath,jwk,take,record,
    stockOrigin:stock.origin,assertStockIdentity:stock.assertListener});
  requireScope([anonymous.fetch,readImage,journal.current,journal.enabled].every(fn=>typeof fn==='function'));
  const closed=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  const unavailable=()=>new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  return {
    async USERS_J6_PUBLIC_RELEASE(request){
      try{
        scope.live();
        const {hostname}=await request.clone().json();
        const site=scope.sites.find(s=>s.hostname===hostname);
        if(!site||!await journal.enabled(site.siteId))return closed();
        const response=await anonymous.fetch(request);
        if(!response.ok)return response;
        const release=await response.json();
        const row=await journal.current(site.siteId,release.publicationRevision,request.signal);
        requireScope(row.state==='published'&&row.enabled&&release.origin==='https://'+hostname&&
          site.siteId===release.siteId&&release.snapshotId===row.snapshotId&&
          row.materialDigest===digest([release.snapshot,release.references]));
        return Response.json(release,{headers:{'Cache-Control':'no-store'}});
      }catch(error){return error.code==='ENOENT'?closed():unavailable();}
    },
    async USERS_J6_PUBLIC_FILE(request){
      try{
        const locator=await request.clone().json();
        const site=scope.select(locator.siteId);
        if(site.hostname!==locator.hostname||!await journal.enabled(site.siteId))return closed();
        const row=await journal.current(site.siteId,locator.publicationRevision,request.signal);
        const file=row.files.find(f=>f.referenceId===locator.referenceId);
        if(!row.enabled||row.state!=='published'||row.snapshotId!==locator.snapshotId||
          !file||file.assetId!==locator.assetId||file.nativeVersion!==locator.version)return closed();
        // The J6 Worker also checks the exact byte digest and re-reads the
        // projection after draining this stream before exposing any bytes.
        return await readImage(request);
      }catch(error){return error.code==='ENOENT'?closed():unavailable();}
    },
  };
}

// A dedicated operator supplies the already authorized callPublicationOutbox
// and openPublicationReceiver instances. No role lifecycle or retry here.
export async function deliverNativeRevision(scope,{call,observeRelease,invoke,receiver,journal,anonymous,signal}){
  const {target,view,command}=readReleaseCall(call);
  const site=scope.select(target);
  requireScope(view==='receipt'&&site.slot===1&&validId(command.requestId));
  const n=command.publicationRevision+1;
  const state=command.action==='publish'?'published':'unpublished';
  const before=await observeRelease(call,signal);
  const {eventId}=before;
  requireScope(validId(eventId)&&before.state==='pending'&&before.receipt.changed===true);
  await journal.requireReceipt(call,before);
  const current=invoke('current',target);
  requireScope(current.publication_revision===n&&current.state===state);
  const lease=[eventId,crypto.randomUUID(),crypto.randomUUID()];
  scope.live();
  signal.throwIfAborted();
  const claimed=invoke('claim',...lease,0,false,20000);
  requireScope(claimed.claimed===true&&claimed.record.id===eventId&&claimed.record.state==='leased'&&
    claimed.record.lease_generation===1);
  lease.push(1);
  requireScope(Number.isSafeInteger(invoke('start',...lease).dispatch_started_at));
  try{
    scope.live();
    signal.throwIfAborted();
    receiver.admit({event_id:eventId,site_id:target,publication_revision:n,event_type:state});
    requireScope((await receiver.send(eventId)).accepted===true);
  }catch(error){
    requireScope(invoke('unknown',...lease).state==='unknown');
    throw error;
  }
  requireScope(invoke('finish',...lease,'delivered',n).state==='delivered');
  const response=await anonymous.fetch(new Request('https://users.j6-projection.example.invalid/current',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({hostname:site.hostname}),signal}));
  requireScope(response.status===(state==='published'?200:404));
  const projection=response.status===200?await response.json():null;
  const observed=await observeRelease(call,signal);
  requireScope(observed.eventId===eventId&&observed.state==='delivered');
  return journal.seal(call,projection,observed);
}
