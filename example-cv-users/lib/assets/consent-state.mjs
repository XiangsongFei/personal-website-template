// Same transition function in the isolated Node backend and the native object.
import {assetId as id} from './contract.ts'
const allowed=x=>typeof x==='string'&&(x==='avatar'||x.startsWith('project:')&&id(x.slice(8)))
function requireValue(ok){if(!ok)throw Error('POLICY_CONFLICT')}
export function transition(s,op,p,randomUUID){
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
}
