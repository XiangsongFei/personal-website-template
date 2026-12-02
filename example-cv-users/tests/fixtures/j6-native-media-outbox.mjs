import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {literal} from '../../scripts/j1-a/sql.mjs';
import {j6OutboxWindowSql} from '../../scripts/j6/native-outbox-window.mjs';
import {callPublicationOutbox} from '../../scripts/s411/outbox-flow.mjs';
import {openPublicationReceiver} from '../../scripts/s411/outbox-receiver.mjs';

export async function deliverNativeMediaWithdrawal({run,identity,siteId,root,sql,callAsRole,take,record}){
  const eventRows=()=>JSON.parse(sql(`BEGIN READ ONLY;
    SELECT coalesce(json_agg(to_jsonb(o) ORDER BY publication_revision),'[]') FROM site_private.publication_outbox o
      WHERE site_id=${literal(siteId)};
    ROLLBACK;`));
  const [first,last]=eventRows();
  assert.deepEqual([first?.publication_revision,first?.event_type,first?.state,last?.publication_revision,last?.event_type,last?.state],
    [1,'published','pending',2,'unpublished','pending']);
  const window=j6OutboxWindowSql({run,identity},{siteId,eventIds:[first.id,last.id]});
  const sender=randomUUID(),actual=[];
  const invoke=callPublicationOutbox(callAsRole,take,event=>actual.push(event));
  const claim=event=>{
    const token=randomUUID();
    const result=invoke('claim',event.id,sender,token,0,false,20_000);
    assert.equal(result.claimed,true);
    assert.deepEqual([result.record.id,result.record.state,result.record.lease_generation],[event.id,'leased',1]);
    return [event.id,sender,token,1];
  };
  let receiver;
  try{
    assert.equal(sql(window.observeClosed),'t');
    sql(window.open);
    const old=claim(first);
    assert.equal(invoke('finish',...old,'superseded',2).state,'superseded');
    record('outbox',{eventId:first.id,operationId:first.operation_id,state:'superseded'});
    assert.deepEqual(invoke('current',siteId),{publication_revision:2,state:'unpublished'});
    receiver=await openPublicationReceiver({root,journal:root,take:()=>take({tls:1,deliveries:1})});
    const current=claim(last);
    assert.ok(Number.isSafeInteger(invoke('start',...current).dispatch_started_at));
    record('outbox',{eventId:last.id,operationId:last.operation_id,state:'dispatching'});
    let delivery;
    try{
      receiver.admit({event_id:last.id,site_id:siteId,publication_revision:2,event_type:'unpublished'});
      const reply=await receiver.send(last.id);
      const proof=JSON.parse(readFileSync(join(root,'outbox-'+last.id+'.json'),'utf8'));
      assert.equal(reply.accepted,true);
      assert.deepEqual([proof.event_id,proof.site_id,proof.publication_revision,proof.event_type,proof.mutualTLS,proof.bodySHA256],
        [last.id,siteId,2,'unpublished',true,reply.bodySHA256]);
      delivery={bodySHA256:proof.bodySHA256,mutualTLS:proof.mutualTLS,publicationRevision:proof.publication_revision};
    }catch(error){
      assert.equal(invoke('unknown',...current).state,'unknown');
      record('outbox',{eventId:last.id,operationId:last.operation_id,state:'UNKNOWN'});
      throw error;
    }
    assert.equal(invoke('finish',...current,'delivered',2).state,'delivered');
    const deny=invoke('claim',last.id,sender,randomUUID(),1,false,1000);
    assert.equal(deny.claimed,false);
    assert.deepEqual(eventRows().map(row=>[row.id,row.operation_id,row.state,row.lease_generation]),
      [[first.id,first.operation_id,'superseded',1],[last.id,last.operation_id,'delivered',1]]);
    record('outbox',{eventId:last.id,operationId:last.operation_id,state:'delivered',...delivery});
    return {events:actual.length,delivered:last.id,superseded:first.id};
  }finally{
    try{await receiver?.close();}
    finally{sql(window.close);assert.equal(sql(window.observeClosed),'t','J6_B_OUTBOX_RETIREMENT');}
  }
}
