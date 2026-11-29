import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {publicationBasis} from '../../lib/publication/transaction.ts';
import {outboxRole} from '../../scripts/s411/outbox-flow.mjs';

const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sqlError=code=>Object.assign(Error('synthetic SQLSTATE'),{stderr:'ERROR:  '+code+': synthetic'});

export function publicationNativeObservations(fixture,actors){
  const checkedOutbox=new Map();
  const fileReferences=new Map();
  const expired=new Set();
  let outboxEnabled=false;
  const actorBySid=sid=>actors.find(actor=>actor.sid===sid);
  const siteById=id=>actors.find(actor=>actor.site===id);
  function observeSite(siteId){
    assert.ok(siteById(siteId));
    const state=fixture.state(siteId);
    const receipts=state.receipts.map(({requestId,receipt})=>({
      operationId:requestId,key:requestId,digest:receipt.digest,state:'succeeded',
      result:{site_id:receipt.siteId,requestId,digest:receipt.digest,pointer:receipt.pointer,changed:receipt.changed},
    }));
    const events=state.events.map(event=>({revision:event.revision,snapshotId:event.snapshotId,
      state:event.snapshotId?'published':'unpublished',
      operationId:receipts.find(row=>row.result.changed&&row.result.pointer.revision===event.revision).operationId,audited:true}));
    return {
      pointer:state.pointer,receipts,events,fileReferences:fileReferences.get(siteId)??0,
      snapshots:state.snapshots.map(snapshot=>{
        const record=snapshot.saved.introduction.record;
        const legacyPayload={schema_version:1,entries:record?[{
          id:record.id,position:record.position,translations:Object.fromEntries(['zh','en']
            .filter(key=>Object.hasOwn(record.translations,key)).map(key=>[key,record.translations[key]])),
        }]:[]};
        const material={introduction:legacyPayload,sections:Object.fromEntries(snapshot.saved.sections.map(
          ({section,revision,content})=>[section,{revision,content}],
        ))};
        return {id:snapshot.id,basis:publicationBasis(snapshot.saved),material,approved:snapshot.publicText,
          digestEncoding:'js-json-stringify-v1',legacyPayload,digest:sha(legacyPayload),materialSha256:sha(material)};
      }),
      outbox:state.outbox.map(row=>{
        const event=row.event;
        return checkedOutbox.get(event.id)??{id:event.id,site_id:siteId,publication_revision:event.revision,
          operation_id:events.find(item=>item.revision===event.revision).operationId,event_type:event.snapshotId?'published':'unpublished',
          state:'pending',lease_generation:0,attempt_count:0};
      }).map(row=>structuredClone(row)),
    };
  }
  function execOutbox(name,sql){
    if(!outboxEnabled)throw sqlError('PT503');
    const [target,,token]=[...sql.matchAll(/'([a-f0-9-]{36})'::uuid/g)].map(match=>match[1]);
    if(name==='read_text_outbox_publication'){
      const {pointer}=observeSite(target);
      return {publication_revision:pointer.revision,state:pointer.snapshotId?'published':'unpublished'};
    }
    const row=actors.flatMap(actor=>observeSite(actor.site).outbox).find(event=>event.id===target);
    assert.ok(row);
    let result=row;
    switch(name){
      case 'claim_text_outbox': {
        const leaseMs=Number(/,([0-9]+)::integer\)/.exec(sql)[1]);
        if(row.state==='leased'&&row.lease_until<=Date.now())row.state='failed';
        const allowed=row.state==='pending'||(row.state==='failed'&&sql.includes('true::boolean'));
        if(allowed)Object.assign(row,{state:'leased',lease_token:token,lease_until:Date.now()+leaseMs,
          lease_generation:row.lease_generation+1,attempt_count:row.attempt_count+1,dispatch_started_at:null});
        result={claimed:allowed,record:row};
        break;
      }
      case 'start_text_outbox':
        if(token!==row.lease_token||row.lease_until<=Date.now())throw sqlError('PT409');
        if(row.dispatch_started_at!==null)throw sqlError('PT503');
        row.dispatch_started_at=Date.now();
        break;
      case 'finish_text_outbox': row.state=sql.includes("'superseded'")?'superseded':'delivered';break;
      case 'fail_text_outbox': row.state='failed';break;
      case 'unknown_text_outbox': row.state='unknown';break;
      case 'read_text_outbox': break;
      default: assert.fail(name);
    }
    checkedOutbox.set(target,row);
    return result;
  }
  return {
    observeSite,
    bindHistoricalFiles(actor){
      fileReferences.set(actor.site,6);
      return 6;
    },
    obs(query){
      if(query.includes('s411_snapshot_text x')){
        const site=/p.site_id='([a-f0-9-]{36})'/.exec(query)[1];
        return observeSite(site);
      }
      if(query.includes('json_agg(to_jsonb(o))')){
        const ids=[...query.matchAll(/'([a-f0-9-]{36})'/g)].map(match=>match[1]);
        return ids.map(id=>checkedOutbox.get(id));
      }
      if(query.includes('to_json(public_read_enabled)'))return !fixture.controls.publicDisabled;
      const principal=/WHERE (?:owner_sid|id)='([a-f0-9-]{36})'/.exec(query)?.[1];
      const actor=actorBySid(principal);
      assert.ok(actor);
      if(query.includes("'opened',opened_at"))return {opened:'2026-11-28T10:00:00Z',expires:'2026-11-28T10:22:00Z'};
      if(query.includes('nativeSessionStillValid'))return {
        nativeSessionStillValid:!expired.has(actor.sid),grantRevoked:fixture.controls.baseDenied.has(actor.uid),
        independentPublicationStillValid:!fixture.controls.deniedSubjects.has(actor.uid),
      };
      assert.ok(query.includes('publicationCurrent'));
      return {expired:expired.has(actor.sid),grantCurrent:!fixture.controls.baseDenied.has(actor.uid),
        publicationCurrent:!fixture.controls.deniedSubjects.has(actor.uid)};
    },
    sql(text,role){
      if(role){
        assert.equal(role,outboxRole);
        const name=/SELECT site_private\.([a-z_]+)\(/.exec(text)[1];
        return JSON.stringify(execOutbox(name,text));
      }
      if(text.includes('SET outbox_enabled=')){
        outboxEnabled=text.includes('SET outbox_enabled=true');
        return;
      }
      if(text.includes('SET public_read_enabled=false')){
        fixture.controls.publicDisabled=true;
        return;
      }
      const uuid=/'([a-f0-9-]{36})'/.exec(text)?.[1];
      const actor=text.includes('business_session_grants')?actors.find(item=>item.grant===uuid):actorBySid(uuid);
      assert.ok(actor);
      if(text.includes('s410_history_grants'))fixture.controls.historyDeniedSubjects.add(actor.uid);
      else if(text.includes('s411_publication_grants')){
        if(text.includes('expires_at=clock_timestamp()'))fixture.controls.deniedSubjects.add(actor.uid);
        else fixture.controls.deniedSubjects.delete(actor.uid);
      }
      else if(text.includes('business_session_grants'))fixture.controls.baseDenied.add(actor.uid);
      else {
        assert.ok(text.includes('auth.sessions'));
        fixture.auth.expireSession(actor.sid);
        expired.add(actor.sid);
      }
    },
  };
}
