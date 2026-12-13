// Observer side only. Never obtain the current tip from the database being
// restored. The independent custodian fences reads before any transition.
import {constants} from 'node:fs';
import {link,lstat,open,realpath,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {canonical,digest} from '../../j2/directory.mjs';
import {readReleaseCall,readReleaseReply} from '../../../lib/publication/owner-site-release-contract.ts';
import {assetLimit,assetSha256,slotKind} from '../../../lib/assets/contract.ts';
import {label,requireScope,validId} from './window.mjs';

async function directory(root){
  const info=await lstat(root);
  requireScope(info.isDirectory()&&(info.mode&0o077)===0&&await realpath(root)===root);
}

async function store(root,key,record){
  const bytes=canonical(record);
  const tmp=join(root,randomUUID()+'.pending');
  const file=await open(tmp,'wx',0o600);
  try{
    try{
      await file.writeFile(bytes);
      await file.sync();
    }finally{await file.close();}
    // The sequence name is a single-use slot, even for two competing writers.
    await link(tmp,join(root,key));
  }finally{await unlink(tmp);}
  const dir=await open(root,constants.O_RDONLY|constants.O_DIRECTORY);
  try{await dir.sync();}finally{await dir.close();}
  return label(bytes);
}

function slot(scope,siteId,sequence){
  requireScope(Number.isSafeInteger(sequence)&&sequence>0);
  return [scope.windowId,siteId,sequence,'json'].join('.');
}

async function load(root,scope,siteId,tip){
  requireScope(tip.windowId===scope.windowId&&tip.siteId===siteId);
  const key=slot(scope,siteId,tip.sequence);
  requireScope(assetSha256(tip.sha256));
  const file=await open(join(root,key),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let bytes;
  try{
    const info=await file.stat();
    requireScope(info.isFile()&&info.size<=1024*1024&&(info.mode&0o077)===0);
    bytes=await file.readFile();
  }finally{await file.close();}
  requireScope(label(bytes)===tip.sha256);
  const row=JSON.parse(bytes);
  const generation=scope.generation(siteId);
  requireScope(row.sequence===tip.sequence&&row.windowId===scope.windowId&&row.siteId===siteId&&
    row.target===scope.target&&row.workerVersion===scope.workerVersion&&
    row.bindingId===generation.bindingId&&row.verifiedAt===generation.verifiedAt);
  return row;
}

function images(release){
  const files=release.snapshot.material.files;
  const refs=release.references;
  requireScope(Array.isArray(files)&&Array.isArray(refs)&&files.length===refs.length&&refs.length<=1000&&
    new Set(refs.map(r=>r.referenceId)).size===refs.length&&new Set(refs.map(r=>r.slot)).size===refs.length);
  return refs.map(({referenceId,slot})=>{
    const file=files.find(f=>f.slot===slot);
    requireScope(file&&validId(referenceId));
    const {assetId,objectVersion,nativeVersion,kind,size,sha256}=file;
    requireScope([assetId,objectVersion,nativeVersion].every(validId)&&slotKind(slot)===kind&&['avatar','image'].includes(kind)&&
      Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind)&&assetSha256(sha256));
    return {referenceId,assetId,objectVersion,nativeVersion,kind,size,sha256};
  });
}

// A null previous tip is only valid for the first transition from revision 0.
// The caller seals the returned tip independently, after copying the evidence.
export async function retain(root,scope,siteId,previous,change){
  const site=scope.select(siteId);
  const generation=scope.generation(siteId);
  await directory(root);
  const prior=previous===null?null:await load(root,scope,siteId,previous);
  const revision=prior?.publicationRevision??0;
  const sequence=(prior?.sequence??0)+1;
  const base={windowId:scope.windowId,target:scope.target,siteId,ownerId:site.ownerId,domainId:site.domainId,
    hostname:site.hostname,workerVersion:scope.workerVersion,bindingId:generation.bindingId,
    verifiedAt:generation.verifiedAt,sequence,previous:previous?.sha256??null};
  requireScope(assetSha256(change.evidenceSHA256));
  let row;
  if(change.kind==='suspend'){
    // This event closes the mapping, never fabricates a withdrawal receipt.
    requireScope(change.bindingId===base.bindingId&&change.verifiedAt===base.verifiedAt&&
      change.siteId===siteId&&change.domainId===site.domainId&&change.hostname===site.hostname&&
      change.enabled===false&&change.automatic===false);
    row={...base,enabled:false,state:prior?.state??'unpublished',snapshotId:prior?.snapshotId??null,
      publicationRevision:revision,observedRevision:prior?.observedRevision??0,files:[]};
  }else{
    const call=readReleaseCall(change.call);
    requireScope(call.target===siteId&&call.view==='receipt'&&change.kind===call.command.action);
    const {receipt}=readReleaseReply(change.reply,call,true);
    requireScope(receipt?.changed===true&&call.command.publicationRevision===revision);
    const {snapshotId,revision:next}=receipt.pointer;
    const {eventId,observedRevision,bodySHA256}=change.invalidation;
    const publishing=change.kind==='publish';
    requireScope(validId(receipt.requestId)&&(prior?.snapshotId??null)!==snapshotId&&
      (!publishing||(validId(snapshotId)&&validId(call.command.sourceVersionId))));
    // The two-site pilot serializes transitions. A later observed revision
    // needs independent reconciliation, never lowering the proven floor.
    const state=publishing?'published':'unpublished';
    requireScope(validId(eventId)&&observedRevision===next&&bodySHA256===label(JSON.stringify({
      event_id:eventId,site_id:siteId,publication_revision:next,event_type:state})));
    const release=change.projection;
    const enabled=generation.enabled&&prior?.enabled!==false;
    if(publishing){
      scope.live();
      requireScope(enabled&&release.siteId===siteId&&release.origin==='https://'+site.hostname&&
        release.snapshotId===snapshotId&&release.publicationRevision===next);
    }else requireScope(release===null);
    row={...base,enabled,state,snapshotId,publicationRevision:next,observedRevision,eventId,bodySHA256,
      receiptDigest:receipt.digest,requestId:receipt.requestId,sourceVersionId:call.command.sourceVersionId,
      materialDigest:publishing?digest([release.snapshot,release.references]):null,
      files:publishing?images(release):[]};
  }
  const key=slot(scope,siteId,sequence);
  const sha256=await store(root,key,{...row,kind:change.kind,evidenceSHA256:change.evidenceSHA256});
  return {windowId:scope.windowId,siteId,sequence,sha256};
}

// No directory scan, local "latest" file or fallback to an earlier receipt.
// latest must resolve an independently authenticated, currently unfenced tip.
export function checkpointReader(root,scope,latest){
  return async({windowId,siteId},signal)=>{
    scope.live();
    scope.select(siteId);
    requireScope(windowId===scope.windowId);
    signal.throwIfAborted();
    await directory(root);
    const tip=await latest({windowId,siteId},signal);
    requireScope(tip?.complete===true&&tip.windowId===windowId&&tip.siteId===siteId);
    const row=await load(root,scope,siteId,tip);
    const confirmed=await latest({windowId,siteId},signal);
    requireScope(confirmed?.complete===true&&confirmed.windowId===windowId&&confirmed.siteId===siteId&&
      confirmed.sequence===row.sequence&&confirmed.sha256===tip.sha256);
    signal.throwIfAborted();
    scope.live();
    return {...row,complete:true};
  };
}

// Only the custodian writes here. Two independently provisioned roots outside
// the disposable source are required. A partial pair never admits a reader.
export async function nativeJournal(scope,root,vault){
  const run=scope.target;
  requireScope(/^j6-b-[a-f0-9]{16}$/.test(run));
  const roots=[root,vault],source='/private/tmp/ecv-'+run;
  for(const path of roots){
    await directory(path);
    requireScope(path!==source&&!path.startsWith(source+'/')&&!source.startsWith(path+'/'));
  }
  requireScope(root!==vault&&!root.startsWith(vault+'/')&&!vault.startsWith(root+'/'));
  const pins=await Promise.all(roots.map(path=>lstat(path)));
  requireScope(pins[0].dev!==pins[1].dev||pins[0].ino!==pins[1].ino);
  async function check(){
    for(const [i,path] of roots.entries()){
      await directory(path);
      const info=await lstat(path);
      requireScope(info.ino===pins[i].ino&&info.dev===pins[i].dev);
    }
  }
  async function read(path,name){
    const file=await open(join(path,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const info=await file.stat();
      requireScope(info.isFile()&&info.size<=16384&&(info.mode&0o077)===0);
      return JSON.parse(await file.readFile('utf8'));
    }finally{await file.close();}
  }
  async function both(name){
    await check();
    const [a,b]=await Promise.all(roots.map(path=>read(path,name)));
    requireScope(digest(a)===digest(b));
    return a;
  }
  async function write(name,row){
    await check();
    await store(vault,name,row);
    await store(root,name,row);
    requireScope(digest(await both(name))===digest(row));
  }
  async function absent(name){
    for(const path of roots){
      try{await lstat(join(path,name));}
      catch(error){if(error.code==='ENOENT')continue;throw error;}
      return false;
    }
    await check();
    return true;
  }
  const key=(siteId,suffix)=>[scope.windowId,scope.select(siteId).siteId,suffix].join('.');
  const mapping=siteId=>{
    const {hostname,domainId,ownerId}=scope.select(siteId);
    const {bindingId,verifiedAt}=scope.generation(siteId);
    return {run,windowId:scope.windowId,workerVersion:scope.workerVersion,siteId,ownerId,domainId,hostname,bindingId,verifiedAt};
  };
  async function registered(siteId){
    requireScope(digest(await both(key(siteId,'registered')))===digest(mapping(siteId)));
  }
  async function enabled(siteId){
    await registered(siteId);
    return absent(key(siteId,'stopped'));
  }
  const intent=(siteId,revision)=>key(siteId,revision+'.intent');
  async function filesReady(siteId,files){
    for(const {assetId,objectVersion,nativeVersion,sha256,size} of files){
      const evidence=await both(key(siteId,assetId+'.creation'));
      requireScope(evidence.run===run&&evidence.sha256===sha256&&evidence.size===size&&evidence.siteId===siteId&&evidence.assetId===assetId&&
        evidence.objectKey===siteId+'/'+assetId+'/'+objectVersion+'.png'&&evidence.nativeVersion===nativeVersion);
    }
  }
  async function anchor(siteId,n){
    requireScope(Number.isSafeInteger(n)&&n>0);
    const tip=await both(key(siteId,n+'.anchor'));
    requireScope(tip.sequence===n);
    const copy=await load(vault,scope,siteId,tip);
    requireScope(copy.publicationRevision===n&&validId(copy.eventId)&&validId(copy.requestId));
    const receipt=await both(key(siteId,copy.requestId+'.receipt'));
    const ack=await read(vault,'outbox-'+copy.eventId+'.json');
    requireScope(copy.evidenceSHA256===digest([receipt,ack]));
    await filesReady(siteId,copy.files);
    return tip;
  }
  async function preflight(body){
    const {target,command,view}=readReleaseCall(body);
    requireScope(view==='submit'&&validId(command.requestId));
    const n=command.publicationRevision;
    requireScope(Number.isSafeInteger(n+1));
    await registered(target);
    if(command.action==='publish'){
      requireScope(await enabled(target));
      if(n>0){
        const prior=await load(vault,scope,target,await anchor(target,n));
        requireScope(prior.sourceVersionId!==command.sourceVersionId);
      }
    }else{
      // A missing media proof must not prevent an emergency withdrawal.
      requireScope(n>0);
      if(!await absent(key(target,n+'.anchor'))){
        const prior=await load(vault,scope,target,await both(key(target,n+'.anchor')));
        requireScope(prior.state==='published');
      }
    }
    scope.live();
  }
  async function requireReceipt(call,observed){
    const {target,command,view}=readReleaseCall(call);
    requireScope(view==='receipt'&&validId(observed.eventId));
    const n=command.publicationRevision;
    const pending=await both(intent(target,n));
    requireScope(digest(pending)===digest({mapping:mapping(target),command}));
    const {eventId}=observed;
    const confirmed=await both(key(target,command.requestId+'.receipt'));
    requireScope(digest(confirmed)===digest({call,reply:{state:'confirmed',receipt:observed.receipt},eventId}));
    return confirmed;
  }
  return Object.freeze({
    requireReceipt,
    async register(record){
      scope.live();
      requireScope(digest(record)===digest(mapping(record.siteId)));
      await write(key(record.siteId,'registered'),record);
    },
    async stop(record){
      requireScope(digest(record)===digest(mapping(record.siteId)));
      await registered(record.siteId);
      await write(key(record.siteId,'stopped'),record);
    },
    enabled,
    preflight,
    async begin(body){
      await preflight(body);
      const {target,command}=body;
      // Exclusive slot is durable before dispatch, including lost replies.
      await write(intent(target,command.publicationRevision),{mapping:mapping(target),command});
    },
    async confirm(call,reply,observed){
      const {target,command,view}=readReleaseCall(call);
      requireScope(view==='receipt'&&validId(observed.eventId)&&reply.receipt?.changed===true&&
        digest(observed.receipt)===digest(readReleaseReply(reply,readReleaseCall(call),false).receipt));
      const name=key(target,command.requestId+'.receipt');
      const row={call,reply,eventId:observed.eventId};
      if(await absent(name))await write(name,row);
      else requireScope(digest(await both(name))===digest(row));
    },
    async seal(call,projection,observed){
      const {target,command,view}=readReleaseCall(call);
      requireScope(view==='receipt'&&observed.state==='delivered'&&validId(observed.eventId));
      const n=command.publicationRevision;
      const {eventId}=observed;
      const confirmed=await requireReceipt(call,observed);
      // Read the actual receiver file, not a sender-provided digest.
      const ack=await read(vault,'outbox-'+eventId+'.json');
      requireScope(ack.mutualTLS===true&&ack.replyInterrupted===false&&ack.site_id===target&&
        ack.event_id===eventId&&ack.publication_revision===n+1&&
        ack.event_type===(command.action==='publish'?'published':'unpublished'));
      const change={kind:command.action,call,reply:confirmed.reply,projection,evidenceSHA256:digest([confirmed,ack]),
        invalidation:{eventId,observedRevision:n+1,bodySHA256:ack.bodySHA256}};
      if(command.action==='publish')await filesReady(target,images(projection));
      const prior=n===0?null:await anchor(target,n);
      const tip=await retain(root,scope,target,prior,change);
      const row=await load(root,scope,target,tip);
      requireScope(await store(vault,slot(scope,target,tip.sequence),row)===tip.sha256);
      await load(vault,scope,target,tip);
      await write(key(target,tip.sequence+'.anchor'),tip);
      return tip;
    },
    // Never scan for the last surviving file. A restored older projection
    // is fenced by the successor intent even when its result is unknown.
    async current(siteId,revision,signal){
      const latest=async()=>{
        const tip=await anchor(siteId,revision);
        requireScope(await absent(intent(siteId,revision))&&await enabled(siteId));
        return {...tip,complete:true};
      };
      return checkpointReader(root,scope,latest)({windowId:scope.windowId,siteId},signal);
    },
    async saveCreation(proof,verify,{size,sha256}){
      requireScope(assetSha256(sha256)&&Number.isSafeInteger(size)&&size>0&&size<=assetLimit('avatar'));
      const {requestId,leaseId,nativeVersion,committedXid,objectKey}=proof;
      const [siteId,assetId,filename]=objectKey.split('/');
      requireScope(proof.operation==='create'&&proof.committed===true&&proof.allowed===true&&
        [requestId,leaseId,nativeVersion,assetId].every(validId)&&/^[1-9][0-9]{0,19}$/.test(committedXid)&&
        validId(filename.slice(0,-4))&&filename.endsWith('.png')&&objectKey===[siteId,assetId,filename].join('/'));
      requireScope(validId(verify.requestId)&&validId(verify.leaseId)&&verify.requestId!==requestId&&
        verify.leaseId!==leaseId&&verify.nativeVersion===nativeVersion&&verify.objectKey===objectKey);
      await write(key(siteId,assetId+'.creation'),{run,siteId,assetId,size,sha256,objectKey,nativeVersion,requestId,leaseId,committedXid,
        verifyRequest:verify.requestId,verifyLease:verify.leaseId});
    },
  });
}
