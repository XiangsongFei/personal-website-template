import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {literal} from '../j1-a/sql.mjs';
import {assertSocketIdentity} from '../j1-a/target.mjs';
import {createS49TextWire} from '../s49/native-wire.mjs';

const endpoint='https://users.resume.example.invalid';
const denied=()=>Response.json({code:'42501'},{status:403});

// Only the already installed S4.9 joint bridge on this run's Unix socket
// handles synthetic projects. Record exact intents before native dispatch.
export function createJ4SourceText({qualification,take,record,readOnly,isActive}){
  const {owners,ownerTokens,socketPath}=qualification;
  const socket=assertSocketIdentity(socketPath);
  const operations=new Map();
  const calls=[];
  const waiting=()=>[...operations.values()].find(row=>['in-flight','unknown','acknowledged'].includes(row.state));
  const wire=createS49TextWire({socketPath,budget:{http(layer,_label,...categories){
    assert.equal(layer,'postgrest');
    take({rpc:1,...(categories.includes('explicitProjectSaves')?{nativeWrites:1}:{}),
      ...(categories.includes('originalKeyReads')?{keyReads:1}:{})});
  }},observed:row=>calls.push(row),onWrite({input,canonical}){
    const {siteId,requestId,expectedRevision}=input;
    const owner=owners.find(actor=>actor.siteId===siteId);
    assert.ok(owner&&uuid(requestId)&&Number.isSafeInteger(expectedRevision)&&expectedRevision>=0&&typeof canonical==='string');
    assert.ok(!waiting()&&!operations.has(requestId),'J4_TEXT_WRITE_UNRESOLVED');
    const row={siteId,requestId,expectedRevision,digest:sha256(canonical),uid:owner.uid,sid:owner.sid,state:'in-flight'};
    operations.set(requestId,row);
    record('projectIntent',{...row});
    return reply=>{
      row.state=reply.status===200?'acknowledged':reply.status>=500?'unknown':'rejected';
      record('projectIntent',{...row});
    };
  }});
  return {
    waiting,
    async verifyClosedRpc(){
      assertSocketIdentity(socketPath,socket);
      const reply=await wire(new Request(endpoint+'/rpc/get_my_site',{method:'POST',headers:{
        authorization:'Bearer '+ownerTokens[0],'content-type':'application/json',
      },body:'{}'}));
      assert.equal(reply.status,403,'J4_PRIVATE_TEXT_CLOSED_RPC');
      assert.equal((await reply.json()).code,'42501');
      record('privateTextClosedRpc',{http:403,sqlState:'42501'});
    },
    async handle(request){
      const token=request.headers.get('authorization')?.slice('Bearer '.length);
      const owner=owners[ownerTokens.indexOf(token)];
      if(!owner||request.headers.has('cookie'))return denied();
      const path=new URL(request.url).pathname;
      const pending=waiting();
      if(!isActive()&&!pending)return denied();
      if(pending||path==='/rpc/save_resume_text'){
        if(pending&&pending.uid!==owner.uid)return denied();
        const body=await request.clone().json();
        if(path==='/rpc/save_resume_text'&&(pending||body.input?.siteId!==owner.siteId))return denied();
        if(pending&&path!=='/rpc/get_my_site'&&!(path==='/rpc/read_resume_text_operation'&&
          body.target===pending.siteId&&body.operation_id===pending.requestId&&body.request_digest===pending.digest&&
          body.basis===pending.expectedRevision&&body.section_key==='projects'))return denied();
      }
      take({binding:1});
      assertSocketIdentity(socketPath,socket);
      return wire(request);
    },
    confirm(key){
      const row=operations.get(key);
      assert.ok(row&&waiting()===row,'J4_TEXT_ORIGINAL_INTENT_MISSING');
      const id=value=>literal(value)+'::uuid';
      take({sql:1});
      const result=JSON.parse(readOnly(`SELECT coalesce((SELECT json_build_object('revision',p.revision,'content',p.content,
        'requestId',r.request_id,'digest',r.digest,'uid',r.actor_uid,'sid',r.actor_sid,'basis',r.basis_revision)
        FROM site_private.resume_text_receipts r JOIN site_private.resume_text_revisions p USING(site_id,section,request_id,revision)
        WHERE r.site_id=${id(row.siteId)} AND r.section='projects' AND r.request_id=${id(key)}
          AND r.digest=${literal(row.digest)} AND (r.actor_uid,r.actor_sid)=(${id(row.uid)},${id(row.sid)})
          AND r.basis_revision=${row.expectedRevision} AND r.revision=r.basis_revision+1),'null'::json)`));
      row.state=result?'confirmed':'unknown';
      record('projectReconciliation',{...row,proof:result});
      return result;
    },
    diagnostics(){return {rpc:calls,unresolved:waiting()?.requestId??null};},
  };
}
