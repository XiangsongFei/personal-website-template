import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Agent} from 'node:https';
import {uuid} from '../../lib/business/protocol.mjs';
import {localWorkerRequest} from './first-png.mjs';
import {verifySafariAccountSwitch} from './browser-files.mjs';

const projects='/api/sites/resume-text/projects';
const files='/api/files';
const scope='x-workspace-draft-scope';
const utc=value=>`to_char(${value} AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US')||'+00'`;
const json=reply=>JSON.parse(reply.body.toString('utf8'));
const id=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};

export async function verifyJointSecurity({stage,sql,readOnly,control,safari,saveEvidence}){
  const {budget,ownerHeaders,bobHeaders,ownerTokens,usersWorker}=stage;
  const {origin}=usersWorker;
  const [alice,bob]=stage.qualification.owners;
  const asset=files+'/'+stage.png.asset+'/content';
  const observe=query=>{
    budget.take('independentSqlObservations');
    return JSON.parse(readOnly(query));
  };
  const counts=()=>observe(`SELECT json_build_array(
    (SELECT count(*) FROM site_private.resume_text_revisions),(SELECT count(*) FROM site_private.resume_text_receipts),
    (SELECT count(*) FROM site_private.resume_text_record_ids),(SELECT count(*) FROM site_private.s49_file_operations),
    (SELECT count(*) FROM site_private.s49_file_revisions),(SELECT count(*) FROM site_private.s49_file_audit),
    (SELECT count(*) FROM storage.objects),(SELECT count(*) FROM site_data.published_snapshots),
    (SELECT count(*) FROM site_private.publication_outbox));`);
  const before=counts();
  const read=(path,headers,agent)=>localWorkerRequest(origin,path,{headers,agent});
  async function textNative(token,target){
    const response=await stage.authorizeTextRpc(new Request('https://users.resume.example.invalid/rpc/read_resume_text',{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({target,section_key:'projects'}),
    }));
    return {status:response.status,body:await response.json()};
  }
  async function deniedProjectSave(owner,token,basis){
    const input={siteId:owner.siteId,section:'projects',expectedRevision:basis,requestId:randomUUID(),
      content:{entries:[]}};
    const response=await stage.authorizeTextRpc(new Request('https://users.resume.example.invalid/rpc/save_resume_text',{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({input,canonical:JSON.stringify(input)}),
    }));
    assert.equal(response.status,403,'S49_JOINT_PROJECT_SAVE_MUST_BE_DENIED');
    assert.equal((await response.json()).code,'42501');
    return {request:input.requestId,status:403,code:'42501'};
  }
  function qualifiedText(text,owner,revision){
    assert.equal(text.status,200);
    assert.deepEqual([json(text).siteId,json(text).revision],[owner.siteId,revision]);
    assert.match(text.headers['cache-control'],/no-store/);
    return {textRevision:revision,site:owner.siteId};
  }
  const denied=async(path,headers,expected,agent)=>{
    const answer=await read(path,headers,agent);
    assert.ok(expected.includes(answer.status),'S49_JOINT_DENIAL_'+answer.status);
    assert.match(answer.headers['cache-control'],/no-store/);
    return answer;
  };
  await denied(projects,undefined,[401]);
  await denied(asset,undefined,[401]);
  await denied(projects,{...bobHeaders,[scope]:ownerHeaders[scope]},[409]);
  await denied(asset,bobHeaders,[404]);
  const cross=await textNative(ownerTokens[1],alice.siteId);
  assert.equal(cross.status,403);
  assert.equal(cross.body.code,'42501');
  const disallowed=JSON.stringify({siteId:alice.siteId,section:'skills',requestId:randomUUID(),expectedRevision:0,
    content:{entries:[]}});
  const refused=await localWorkerRequest(origin,'/api/sites/resume-text/save',{method:'POST',headers:{...ownerHeaders,
    origin,'content-type':'application/json','content-length':Buffer.byteLength(disallowed)},body:disallowed});
  assert.equal(refused.status,403);
  assert.match(refused.headers['cache-control'],/no-store/);

  // Temporarily age only this disposable fixture. Restore its exact original
  // deadline so the emergency-close check can use a second live Owner.
  const bobTime=observe(`SELECT json_build_object('deadline',${utc('not_after')},'grantLive',EXISTS(
    SELECT FROM site_private.business_session_grants WHERE id=${id(bob.grantId)} AND revoked_at IS NULL
      AND expires_at>clock_timestamp())) FROM auth.sessions WHERE (id,user_id)=(${id(bob.sid)},${id(bob.uid)});`);
  assert.ok(bobTime.grantLive&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:[.]\d{1,6})?\+00$/.test(bobTime.deadline));
  const aged=sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second'
    WHERE (id,user_id)=(${id(bob.sid)},${id(bob.uid)}) AND not_after='${bobTime.deadline}'::timestamptz RETURNING ${utc('not_after')};`);
  assert.match(aged,/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:[.]\d{1,6})?\+00$/);
  const expiredText=await denied(projects,bobHeaders,[401,403]);
  const expiredFiles=await denied(files,bobHeaders,[401,403]);
  const expiredNative=await textNative(ownerTokens[1],bob.siteId);
  assert.equal(expiredNative.status,403);
  assert.equal(expiredNative.body.code,'42501');
  const expiredWrite=await deniedProjectSave(bob,ownerTokens[1],0);
  assert.equal(sql(`UPDATE auth.sessions SET not_after='${bobTime.deadline}'::timestamptz
    WHERE (id,user_id)=(${id(bob.sid)},${id(bob.uid)}) AND not_after='${aged}'::timestamptz
      AND '${bobTime.deadline}'::timestamptz>clock_timestamp() RETURNING true;`),'t');
  saveEvidence('jointExpiry',{text:expiredText.status,files:expiredFiles.status,nativeCode:expiredNative.body.code,
    write:expiredWrite,grantActive:true,syntheticDeadlineRestored:true});

  // A HEAD response can end its connection. Keep the text and file
  // before/after pairs on independent pools so HEAD cannot evict the file socket.
  const textAgent=new Agent({keepAlive:true,maxSockets:1,maxFreeSockets:1});
  const fileAgent=new Agent({keepAlive:true,maxSockets:1,maxFreeSockets:1});
  let aliceRead;
  try{
    aliceRead=qualifiedText(await read(projects,ownerHeaders,textAgent),alice,2);
    const warmFile=await read(asset,ownerHeaders,fileAgent);
    assert.equal(warmFile.status,200);
    assert.match(warmFile.headers['cache-control'],/no-store/);
    assert.equal(sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
      WHERE id=${id(alice.grantId)} AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING true;`),'t');
    const stillLive=observe(`SELECT to_json(EXISTS(SELECT FROM auth.sessions WHERE id=${id(alice.sid)} AND not_after>clock_timestamp()));`);
    assert.equal(stillLive,true);
    const text=await localWorkerRequest(origin,'/api/sites/resume-text/preview',{method:'HEAD',headers:ownerHeaders,agent:textAgent});
    assert.equal(text.status,403);
    assert.match(text.headers['cache-control'],/no-store/);
    const file=await denied(asset,ownerHeaders,[403],fileAgent);
    assert.deepEqual([text.reusedSocket,file.reusedSocket],[true,true],'S49_JOINT_WARM_CONNECTION_CHANGED');
    const revokedWrite=await deniedProjectSave(alice,ownerTokens[0],2);
    saveEvidence('jointRevocation',{text:text.status,files:file.status,write:revokedWrite,sessionActive:true,sameConnection:true});
  }finally{
    textAgent.destroy();
    fileAgent.destroy();
  }
  await verifySafariAccountSwitch({stage,safari,saveEvidence,verifyEndedSession(){
    const proof=observe(`SELECT json_build_object(
      'sessionEnded',NOT EXISTS(SELECT FROM auth.sessions WHERE (id,user_id)=(${id(alice.sid)},${id(alice.uid)})),
      'refreshEnded',NOT EXISTS(SELECT FROM auth.refresh_tokens WHERE session_id=${id(alice.sid)} AND revoked IS DISTINCT FROM true));`);
    assert.deepEqual(proof,{sessionEnded:true,refreshEnded:true});
    return proof;
  }});
  const bobRead=qualifiedText(await read(projects,bobHeaders),bob,0);
  control.emergencyClose(stage.runId);
  const emergency=await Promise.all([denied(projects,bobHeaders,[403]),denied(files,bobHeaders,[403])]);
  const closed=observe(`SELECT json_build_object('windows',(SELECT count(*) FROM s49_text_bridge.windows),
    'activeRuns',(SELECT count(*) FROM site_private.s49_native_runs WHERE closed_at IS NULL),
    'session',EXISTS(SELECT FROM auth.sessions WHERE id=${id(bob.sid)} AND not_after>clock_timestamp()),
    'grant',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${id(bob.grantId)}
      AND revoked_at IS NULL AND expires_at>clock_timestamp()));`);
  assert.deepEqual(closed,{windows:0,activeRuns:0,session:true,grant:true});
  assert.deepEqual(counts(),before);
  saveEvidence('jointSecurity',{alice:aliceRead,bob:bobRead,crossSite:cross.status,otherSection:refused.status,
    emergency:emergency.map(reply=>reply.status),closed,mutations:0});
}
