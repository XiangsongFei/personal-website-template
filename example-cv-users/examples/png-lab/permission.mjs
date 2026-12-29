import {workspace,slots,projectSlots} from './publication.mjs';
// Local demonstration. A live website must repeat this check on every image
// and derivative read and invalidate old cached URLs when the epoch changes.
export function privateSite(saved,ids){
 const allowed=ids?projectSlots(ids):slots;
 const raw=workspace(saved?.raw,allowed),grants=new Map(saved?.grants),visible=new Map(saved?.visible);
 let epoch=saved?.epoch??0;
 const current=slot=>allowed.includes(slot)&&!!raw.draft[slot]&&grants.get(slot)===raw.draft[slot];
 const publicView=()=>Object.freeze(Object.fromEntries([...visible].filter(([k,id])=>allowed.includes(k)&&id===raw.visitor[k])));
 return {
  upload:raw.upload,image:raw.image,history:raw.history,
  get revision(){return raw.revision;},get draft(){return raw.draft;},get live(){return raw.live;},
  get visitor(){return publicView();},get epoch(){return epoch;},current,
  snapshot:()=>({raw:raw.snapshot(),grants:[...grants],visible:[...visible],epoch}),
  save(cmd,network){
   const before=raw.draft[cmd.slot];
   try{return raw.save(cmd,network);}
   finally{if(before!==raw.draft[cmd.slot])grants.delete(cmd.slot);}
  },
  authorize(slot,id){
   if(!allowed.includes(slot)||!id||raw.draft[slot]!==id)throw Error('STALE_IMAGE');
   grants.set(slot,id);
  },
  revoke(slot){grants.delete(slot);visible.delete(slot);epoch++;},
  publish(expected){
   const allowed=Object.fromEntries(Object.entries(raw.draft).filter(([k])=>current(k)));
   const index=raw.publish(expected,allowed);
   visible.clear();for(const [key,id] of Object.entries(allowed))visible.set(key,id);
   epoch++;return index;
  },
  restore(index,expected){raw.restore(index,expected);grants.clear();},
  resolve(surface,slot,version){
   if(!allowed.includes(slot))return;
   if(['workspace','private'].includes(surface))return raw.draft[slot];
   if(surface==='website'&&version===epoch)return publicView()[slot];
   return undefined;
  },
 };
}
