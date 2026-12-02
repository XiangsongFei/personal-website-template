import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {literal} from '../j1-a/sql.mjs';
import {j6aSceneId} from '../j6/native-target.mjs';
import {j6OutboxWindowSql} from '../j6/native-outbox-window.mjs';
import {callPublicationOutbox} from '../s411/outbox-flow.mjs';
import {openPublicationReceiver} from '../s411/outbox-receiver.mjs';

export async function retainJ2RecoveryOutbox({run,identity,siteId,root,sql,callAsRole,take,record}){
  assert.match(run,/^j6-c-[0-9a-f]{16}$/);
  const observation=()=>JSON.parse(sql(`BEGIN READ ONLY;
    SELECT json_agg(json_build_object('id',id,'revision',publication_revision,'state',state,'attempts',attempt_count)
      ORDER BY publication_revision) FROM site_private.publication_outbox WHERE site_id=${literal(siteId)};
    ROLLBACK;`));
  const [first,last]=observation();
  assert.deepEqual([first.revision,first.state,last.revision,last.state],[1,'pending',2,'pending']);
  const window=j6OutboxWindowSql({run,identity},{siteId,eventIds:[first.id,last.id]},{recoverySource:true});
  const sender=j6aSceneId(run,'recovery/outbox-dispatcher');
  const invoke=callPublicationOutbox(callAsRole,take,evidence=>record('recovery-outbox-rpc',evidence));
  const claim=(event,label)=>{
    const lease=j6aSceneId(run,'recovery/outbox-lease/'+label);
    const granted=invoke('claim',event.id,sender,lease,0,false,20_000);
    assert.equal(granted.claimed,true,'J2_C2_OUTBOX_NOT_CLAIMED');
    return [event.id,sender,lease,1];
  };
  let receiver;
  try{
    assert.equal(sql(window.observeClosed),'t');
    sql(window.open);
    assert.equal(invoke('finish',...claim(first,'old'),'superseded',2).state,'superseded');
    const attempt=claim(last,'current');
    assert.ok(Number.isSafeInteger(invoke('start',...attempt).dispatch_started_at),'J2_C2_OUTBOX_START');
    record('recovery-outbox-hold',{id:last.id,state:'dispatching'});
    receiver=await openPublicationReceiver({root,journal:root,take:()=>take({tls:1,deliveries:1})});
    receiver.admit({event_id:last.id,site_id:siteId,publication_revision:2,event_type:'unpublished'},{loseReply:true});
    await assert.rejects(receiver.send(last.id));
    const witnessed=JSON.parse(readFileSync(join(root,'outbox-'+last.id+'.json'),'utf8'));
    assert.deepEqual([witnessed.event_id,witnessed.site_id,witnessed.publication_revision,witnessed.replyInterrupted],
      [last.id,siteId,2,true],'J2_C2_OUTBOX_LOCAL_RECEIVER');
    assert.equal(invoke('unknown',...attempt).state,'unknown');
    const [old,held]=observation();
    assert.equal(old.state,'superseded');
    assert.deepEqual(held,{...last,state:'unknown',attempts:1});
    assert.equal(invoke('claim',last.id,sender,j6aSceneId(run,'recovery/outbox-lease/blocked'),1,false,1000).claimed,false);
    record('recovery-outbox-hold',{id:last.id,state:'unknown',attempts:1,localAcknowledgementWithheld:true,redispatched:false});
    return held;
  }finally{
    try{await receiver?.close();}
    finally{sql(window.close);assert.equal(sql(window.observeClosed),'t','J2_C2_OUTBOX_WINDOW_RETIRED');}
  }
}
