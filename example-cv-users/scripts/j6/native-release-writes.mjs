import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {issuer} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {j6aNativeTarget} from './native-target.mjs';

const endpoint='https://users.j6-owner-release.example.invalid/rpc/j6_owner_release';
const error=(status,code)=>Response.json({code},{status,headers:{'Cache-Control':'no-store'}});
const stopped=()=>error(503,'COMMIT_UNKNOWN');
const canonical=({action,requestId,publicationRevision,sourceVersionId})=>
  JSON.stringify({action,requestId,publicationRevision,sourceVersionId});
const slotKey=(siteId,{action,publicationRevision,sourceVersionId})=>JSON.stringify([siteId,action,publicationRevision,sourceVersionId]);

export function bindJ6NativeReleaseWrites({run,socketPath,owners,jwk,plan,take,record,reconcile}){
  assert.equal(socketPath,j6aNativeTarget(run).restSocket,'J6_A_WRITE_SOCKET');
  const socket=assertSocketIdentity(socketPath);
  assert.ok([take,record,reconcile].every(fn=>typeof fn==='function'),'J6_A_WRITE_EVIDENCE');
  const principals=new Map();
  for(const {uid,sid,siteId,token} of owners){
    const claims=verifyGoTrueClaims(token,jwk);
    assert.ok([uid,sid,siteId].every(uuid)&&claims.sub===uid&&claims.session_id===sid&&claims.iss===issuer&&
      claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false,'J6_A_WRITE_OWNER');
    principals.set(token,{uid,sid,siteId});
  }
  assert.equal(principals.size,2,'J6_A_WRITE_OWNERS');
  const commands=new Map();
  const browserSlots=new Set();
  const slots=new Set();
  for(const {siteId,command} of plan){
    assert.ok([...principals.values()].some(row=>row.siteId===siteId)&&command&&typeof command==='object'&&
      (command.requestId===null||uuid(command.requestId))&&
      Number.isSafeInteger(command.publicationRevision)&&command.publicationRevision>=0&&
      (command.action==='publish'?uuid(command.sourceVersionId):command.action==='withdraw'&&command.sourceVersionId===null),
      'J6_A_WRITE_PLAN');
    const slot=slotKey(siteId,command);
    assert.ok(!slots.has(slot),'J6_A_WRITE_SLOT_REUSED');
    slots.add(slot);
    if(command.requestId===null){browserSlots.add(slot);continue;}
    assert.ok(!commands.has(command.requestId),'J6_A_WRITE_KEY_REUSED');
    commands.set(command.requestId,{siteId,wireSHA:sha256(canonical(command))});
  }
  assert.ok(slots.size>0&&slots.size<=16,'J6_A_WRITE_PLAN_SIZE');
  let frozen=false,active=false;
  const unknown=new Set();
  return {
    async fetch(request){
      take({binding:1});
      if(request.url!==endpoint||request.method!=='POST'||request.headers.has('cookie')||
        request.headers.get('content-type')!=='application/json')return error(403,'42501');
      const token=/^Bearer ([\w.-]+)$/.exec(request.headers.get('authorization')??'')?.[1];
      const principal=principals.get(token);
      const args=await request.json().catch(()=>null);
      if(!principal||!args||Object.keys(args).sort().join(',')!=='command,target,view_key'||principal.siteId!==args.target||
        !['submit','receipt'].includes(args.view_key))return error(403,'42501');
      const {command,view_key:view}=args;
      const write=view==='submit';
      if(!uuid(command?.requestId)||Object.keys(command).sort().join(',')!=='action,publicationRevision,requestId,sourceVersionId')
        return error(403,'42501');
      if(active||write&&(frozen||unknown.size>0)||!write&&unknown.size>0&&!unknown.has(command.requestId))return stopped();
      const expected={siteId:args.target,wireSHA:sha256(canonical(command))};
      const original=commands.get(command.requestId);
      if(original){
        if(original.siteId!==expected.siteId||original.wireSHA!==expected.wireSHA)return error(403,'42501');
      }else{
        const slot=slotKey(args.target,command);
        if(!write||!browserSlots.delete(slot))return error(403,'42501');
        commands.set(command.requestId,expected);
      }
      const evidence={...principal,...expected,requestId:command.requestId,action:command.action,revision:command.publicationRevision};
      active=true;
      let attempted=false;
      try{
        if(write){
          await record({...evidence,state:'dispatching'});
          if(frozen||request.signal.aborted){await record({...evidence,state:'not-dispatched'});return stopped();}
        }
        assertSocketIdentity(socketPath,socket);
        take({rpc:1,...(write?{releaseWrites:1}:{keyReads:1})});
        if(write&&(frozen||request.signal.aborted)){await record({...evidence,state:'not-dispatched'});return stopped();}
        attempted=true;
        const reply=await unixRpc(socketPath,'j6_owner_release',args,token,'site_api',request.signal,4096);
        const receipt=reply.body?.receipt;
        const confirmed=reply.status===200&&reply.body?.state==='confirmed'&&receipt?.requestId===command.requestId&&
          receipt.site_id===args.target&&/^[a-f0-9]{64}$/.test(receipt.digest);
        if(confirmed){
          if(await reconcile(evidence,receipt)!==true)throw Error('J6_A_RELEASE_RECEIPT_UNVERIFIED');
          await record({...evidence,state:'persisted',digest:receipt.digest});
          unknown.delete(command.requestId);
          return Response.json(reply.body);
        }
        const rejection=[[400,'22023'],[403,'42501'],[409,'PT409'],[503,'PT503']].some(([status,code])=>
          status===reply.status&&code===reply.body?.code);
        if(rejection){
          if(write)await record({...evidence,state:'rejected',status:reply.status,code:reply.body.code});
          return error(reply.status,reply.body.code);
        }
        if(!write&&reply.status===200&&reply.body?.state==='unknown')return Response.json({state:'unknown'});
        throw Error('J6_A_RELEASE_OUTCOME_UNKNOWN');
      }catch{
        if(write&&attempted){
          unknown.add(command.requestId);
          await record({...evidence,state:'UNKNOWN'});
        }else frozen=true;
        return stopped();
      }finally{active=false;}
    },
    freeze(){frozen=true;},
    pending(){return [...unknown];},
  };
}
