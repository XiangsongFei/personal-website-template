import {createHash} from 'node:crypto';
import {exact,uuid} from '../business/protocol.mjs';
import {resolveOutboxRecipientQuery} from './owner-outbox-database.node.mjs';
import {
  matchesPublicationPeer,readPinnedPublicationHeaders,readPinnedPublicationRequest,startPinnedPublicationService,
} from './owner-public-projection.node.mjs';

const sql='SELECT site_private.accept_publication_invalidation($1::uuid,$2::uuid,$3::bigint,$4::text,$5::text) AS accepted';
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const closed=Object.freeze({status:404,headers});
const unavailable=Object.freeze({status:503,headers});

export function createPublicationInvalidationRecipient({origin,executeCommitted}={}){
  const address=typeof origin==='string'?URL.parse(origin):null;
  if(!address||address.protocol!=='https:'||address.origin!==origin||typeof executeCommitted!=='function')
    throw Error('OUTBOX_RECIPIENT_NOT_CONFIGURED');

  return async function handle(req,{trustedFingerprint,peerFingerprint,signal}){
    if(!matchesPublicationPeer(peerFingerprint,trustedFingerprint))return closed;
    let event,bodyHash;
    try{
      const supplied=readPinnedPublicationHeaders(req,address.host,['idempotency-key']);
      const raw=await readPinnedPublicationRequest(req,address.host,'/invalidate',384,['idempotency-key']);
      const {event_id,site_id,publication_revision,event_type}=exact(raw,
        ['event_id','site_id','publication_revision','event_type']);
      event={event_id,site_id,publication_revision,event_type};
      const body=JSON.stringify(event);
      if(!uuid(event_id)||supplied?.get('idempotency-key')!==event_id||!uuid(site_id)||
        !Number.isSafeInteger(publication_revision)||publication_revision<1||
        (event_type!=='published'&&event_type!=='unpublished')||JSON.stringify(raw)!==body)return closed;
      bodyHash=createHash('sha256').update(body).digest('hex');
    }catch{return closed;}
    try{
      signal.throwIfAborted();
      const rows=await executeCommitted(sql,[
        event.event_id,event.site_id,event.publication_revision,event.event_type,bodyHash,
      ],signal);
      signal.throwIfAborted();
      if(!Array.isArray(rows)||rows.length!==1||exact(rows[0],['accepted']).accepted!==true)return unavailable;
      return {status:200,headers,body:JSON.stringify({accepted:true,bodySHA256:bodyHash})};
    }catch(error){return error?.code==='PT404'?closed:unavailable;}
  };
}

export async function startPublicationInvalidationRecipient({
  enabled=false,tls,trustedFingerprint,listenHost,listenPort,origin,executeCommitted,database,
}={}){
  if(enabled!==true)throw Error('OUTBOX_RECIPIENT_NOT_CONFIGURED');
  const receive=createPublicationInvalidationRecipient({
    origin,executeCommitted:resolveOutboxRecipientQuery(executeCommitted,database),
  });
  return startPinnedPublicationService({tls,trustedFingerprint,listenHost,listenPort,responseTimeoutMs:3500,
    handle:(req,peer)=>receive(req,{...peer,trustedFingerprint})});
}
