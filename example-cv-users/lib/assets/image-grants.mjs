// Isolated publication service. Only a trusted, freshly read catalog and a
// confirmed site receipt can populate the public projection.
export function imageGrants(){
 const grants=new Map(),visible=new Map();
 let site,last=0;
 function allowed(c,slot){
  if(!site)site=c.siteId;
  if(!site||site!==c.siteId||!(slot==='avatar'||(slot.startsWith('project:')&&c.projectIds.includes(slot.slice(8)))))throw Error('SLOT');
  const id=c.references[slot];
  return c.files.find(f=>f.id===id&&f.state==='ready'&&f.kind===(slot==='avatar'?'avatar':'image'))?.id;
 }
 function read(c,slot){
  const asset=allowed(c,slot);
  if(grants.get(slot)!==asset)grants.delete(slot);
  return {granted:grants.get(slot),visible:visible.get(slot)};
 }
 function decide(c,slot,id,grant){
  const now=allowed(c,slot);
  if(!grant){grants.delete(slot);visible.delete(slot);return;}
  if(!id||id!==now)throw Error('STALE');
  grants.set(slot,id);
 }
 function confirmed(c,receipt,action){
  if(!receipt?.changed||receipt.site_id!==c.siteId||receipt.pointer?.revision!==last+1||
    (site&&site!==c.siteId)||!['withdraw','publish'].includes(action))throw Error('RECEIPT');
  last++;site=c.siteId;visible.clear();
  if(action==='withdraw'){grants.clear();return;}
  for(const [slot,id]of grants){
   if(slot!=='avatar'&&!c.projectIds.includes(slot.slice(8))){grants.delete(slot);continue;}
   if(id===allowed(c,slot))visible.set(slot,id);else grants.delete(slot);
  }
 }
 return {read,decide,confirmed,restore(){grants.clear();},projection(){return Object.fromEntries(visible);}};
}
