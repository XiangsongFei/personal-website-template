import {deny,exact,uuid} from '../../lib/business/protocol.mjs';
import {projectJ6PublishedText} from './public-text-contract.mjs';

const validRevision=value=>Number.isSafeInteger(value)&&value>0;

// This local cache only memoizes public text derived from immutable snapshots.
// The adapter must resolve the live verified address for every read, even hits.
export function createJ6PublicProjectionCache(readCurrentVerifiedAddress){
  const projections=new Map();
  const invalidatedThrough=new Map();
  return {
    async read(origin){
      try{
        const address=new URL(origin);
        if(address.protocol!=='https:'||address.origin!==origin)return null;
        const current=await readCurrentVerifiedAddress(origin);
        const {siteId,pointer,snapshot}=current??{};
        if(current?.origin!==origin||!uuid(siteId)||!uuid(pointer?.snapshotId)||!validRevision(pointer.revision)||
          snapshot?.id!==pointer.snapshotId||snapshot.siteId!==siteId||snapshot.saved?.siteId!==siteId||
          pointer.revision<=(invalidatedThrough.get(siteId)??0))return null;
        const {revision,snapshotId}=pointer;
        const cached=projections.get(siteId);
        if(cached&&revision<cached.revision)return null;
        if(cached?.revision===revision&&cached.snapshotId!==snapshotId)return null;
        const value=cached?.revision===revision?cached.value:
          projectJ6PublishedText({saved:snapshot.saved,hidden:snapshot.hidden});
        projections.set(siteId,{snapshotId,revision,value});
        return {body:structuredClone(value),cacheControl:'no-store'};
      }catch{return null;}
    },

    // Call only with an authenticated, admitted Outbox event. A publication
    // transition retires earlier generations, including delayed cache fills.
    // Invalidations never populate data or alter the live publication pointer.
    invalidate(input){
      const {event_id,site_id,publication_revision,event_type}=
        exact(input,['event_id','site_id','publication_revision','event_type']);
      if(!uuid(event_id)||!uuid(site_id)||!validRevision(publication_revision)||
        !['published','unpublished'].includes(event_type))deny('INVALID_INPUT',400);
      const retiredRevision=event_type==='unpublished'?publication_revision:publication_revision-1;
      const through=Math.max(invalidatedThrough.get(site_id)??0,retiredRevision);
      invalidatedThrough.set(site_id,through);
      const cached=projections.get(site_id);
      return {evicted:cached!==undefined&&cached.revision<=through&&projections.delete(site_id)};
    },
  };
}
