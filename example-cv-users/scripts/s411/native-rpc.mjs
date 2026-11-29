import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {parsePublicationReceipt} from '../../lib/publication/owner-contract.ts';
import {preparePublication} from '../../lib/publication/transaction.ts';

const ownerURL='https://users.publication.example.invalid/rpc/s411_owner_publication';
const publicURL='https://users.public-projection.example.invalid/rpc/s411_public_snapshot';

// The private and anonymous hops have separate credentials and exposed
// schemas. The native transport only receives the one declared RPC per hop.
export function bindPublicationRpc({privateRpc,anonymousRpc,actorForToken,record,independentReceipt}){
  let expectedLoss;
  let queuedCompetition;
  let writesFrozen=false;
  const inflight=new Set(),dispatched=new Map();
  const history=new Map(),pending=new Map(),originals=new Map();

  async function execute(request){
    assert.equal(request.url,ownerURL);
    assert.equal(request.method,'POST');
    assert.equal(request.headers.has('cookie'),false);
    const token=/^Bearer (\S+)$/.exec(request.headers.get('authorization')??'')?.[1];
    assert.ok(token);
    const actor=actorForToken(token);
    assert.ok(actor&&uuid(actor.uid)&&uuid(actor.sid));
    const args=await request.json();
    assert.ok(uuid(args.target)&&Object.hasOwn(args,'command'));
    assert.deepEqual(Object.keys(args).sort(),['command','target','view_key']);
    const {target,view_key:view,command}=args;
    assert.ok(['status','submit','receipt'].includes(view));
    const attempt=view==='status'?null:await preparePublication({siteId:target,uid:actor.uid,sid:actor.sid},command);
    if(view==='status')assert.equal(command,null);
    const key=attempt?.digest;
    if(view==='submit'&&(writesFrozen||pending.size))return Response.json({code:'PT503'},{status:503});
    if(view==='receipt'&&pending.size&&!pending.has(key))return Response.json({code:'42501'},{status:403});

    const evidence={view,site:target,...(attempt?{requestId:attempt.command.requestId,digest:attempt.digest,
      revision:attempt.command.publicationRevision,action:attempt.command.action}:{})};
    if(view==='submit')originals.set(key,{command:attempt.command,scope:attempt.scope});
    const dropReply=view==='submit'&&expectedLoss===target;
    if(dropReply)expectedLoss=undefined;
    const competition=view==='submit'&&queuedCompetition?.site===target?queuedCompetition:null;
    if(competition)queuedCompetition=undefined;
    function unknown(){
      if(view==='submit')pending.set(key,evidence);
      record({...evidence,state:'unknown'});
    }
    let result;
    const dispatch=Symbol();
    try{
      // Hold the first response while the second ordinary authenticated request
      // is issued. A dropped reply applies exclusively to the first operation.
      if(view==='submit')dispatched.set(dispatch,{key,evidence});
      const native=privateRpc(args,token);
      const other=competition?.kickoff(attempt);
      if(other)await Promise.allSettled([native,other]);
      result=await native;
    }
    catch(error){unknown();throw error;}
    finally{dispatched.delete(dispatch);}
    const {status,value}=result;
    if(status>=500&&value?.code!=='PT503')unknown();
    else record({...evidence,status,code:value?.code,reusedSocket:result.reusedSocket});
    if(view==='submit'&&status===200){
      try{parsePublicationReceipt(value,attempt,false);}
      catch{
        unknown();
        return Response.json({code:'UNVERIFIED_RECEIPT'},{status:503});
      }
      history.set(key,{...evidence,receipt:value.receipt,command,scope:attempt.scope});
      if(dropReply){
        unknown();
        return Response.json({code:'LOCAL_RESPONSE_LOST'},{status:503});
      }
    }
    if(view==='receipt'&&pending.has(key)&&status===200&&value.state==='confirmed'){
      let confirmed=false;
      try{
        parsePublicationReceipt(value,attempt,true);
        confirmed=await independentReceipt(evidence,value.receipt)===true;
      }catch{/* The operation remains frozen when independent evidence is unavailable. */}
      if(!confirmed){
        record({...evidence,state:'receipt-not-independently-confirmed'});
        return Response.json({code:'UNVERIFIED_RECEIPT'},{status:503});
      }
      record({...evidence,state:'reconciled'});
      pending.delete(key);
    }
    return Response.json(value,{status});
  }
  function owner(request){
    const task=execute(request);
    inflight.add(task);
    const finished=()=>{inflight.delete(task);};
    void task.then(finished,finished);
    return task;
  }
  async function freezeAndDrain(timeoutMs=6500){
    writesFrozen=true;
    const controller=new AbortController();
    try{
      const settled=await Promise.race([
        Promise.allSettled([...inflight]).then(()=>true),
        wait(timeoutMs,false,{signal:controller.signal,ref:false}),
      ]);
      if(settled)return true;
      for(const {key,evidence} of dispatched.values()){
        pending.set(key,evidence);
        record({...evidence,state:'unknown-dispatch-still-running'});
      }
      return false;
    }finally{controller.abort();}
  }

  async function publicSnapshot(request){
    assert.equal(request.url,publicURL);
    assert.equal(request.method,'POST');
    for(const header of ['cookie','authorization','if-none-match','if-modified-since'])
      assert.equal(request.headers.has(header),false);
    const args=await request.json();
    assert.deepEqual(Object.keys(args),['hostname']);
    assert.match(args.hostname,/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/);
    const {status,value}=await anonymousRpc(args);
    record({view:'public',hostname:args.hostname,status,code:value?.code});
    return Response.json(value,{status});
  }

  return {owner,publicSnapshot,freezeAndDrain,
    pending:()=>structuredClone([...pending.values()]),
    original:digest=>structuredClone(originals.get(digest)),
    submission:digest=>structuredClone(history.get(digest)),
    competeNext(site,kickoff){
      assert.ok(uuid(site)&&!queuedCompetition&&!pending.size&&typeof kickoff==='function');
      queuedCompetition={site,kickoff};
    },
    loseNextReply(site){
      assert.ok(uuid(site)&&!expectedLoss&&!pending.size);
      expectedLoss=site;
    }};
}
