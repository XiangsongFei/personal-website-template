import assert from 'node:assert/strict';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {j6aNativeRun} from './native-target.mjs';

export function checkJ6PrivateDirectory(path){
  const info=lstatSync(path);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700
    &&realpathSync(path)===path,'J6_A_PRIVATE_DIRECTORY');
}

export function openJ6Journal(directory,run){
  assert.match(run,j6aNativeRun);
  checkJ6PrivateDirectory(directory);
  const descriptor=openSync(join(directory,run+'-scene.jsonl'),'ax',0o600);
  try{
    const parent=openSync(directory,'r');
    try{fsyncSync(parent);}finally{closeSync(parent);}
  }catch(error){closeSync(descriptor);throw error;}
  let sequence=0;
  return {
    record(kind,data){
      const json=JSON.stringify({run,sequence:sequence+1,kind,data});
      assert.ok(!/"(?:authorization|cookie|password|access_token|refresh_token|ownerTokens|workerToken|token_digest|token)":/i.test(json)
        &&!/[\w-]{24,}\.[\w-]{25,}\.[\w-]{30,}/.test(json),'J6_A_EVIDENCE_SENSITIVE');
      writeFileSync(descriptor,json+'\n');
      fsyncSync(descriptor);
      sequence++;
    },
    close(){closeSync(descriptor);},
  };
}

export function readJ6Evidence(path,run){
  const lines=checkedFile(path).toString('utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(lines.length&&lines.every((row,index)=>row.run===run&&row.sequence===index+1),'J6_A_EVIDENCE_SEQUENCE');
  return lines;
}

export function unresolvedJ6Evidence(lines){
  const operations=new Map();
  for(const {kind,data} of lines){
    if(['draft','version','appearance','worker-write'].includes(kind)&&data.requestId){
      const key=kind+':'+data.requestId;
      // Replays cannot erase uncertainty on a previous submission. Only an
      // independently observed persisted result can settle an UNKNOWN key.
      if(operations.get(key)!=='UNKNOWN'||data.state==='persisted')operations.set(key,data.state);
    }
  }
  return [...operations.values()].some(state=>['dispatching','UNKNOWN','acknowledged'].includes(state));
}

export function checkJ6Evidence(lines,build,mode){
  assert.deepEqual(lines[0]?.data,{build,mode},'J6_A_EVIDENCE_BUILD');
  assert.equal(unresolvedJ6Evidence(lines),false,'J6_A_EVIDENCE_ORIGINALS');
  const find=kind=>lines.find(row=>row.kind===kind)?.data;
  assert.deepEqual(find('isolation'),{closedOwnerDenied:true,crossTenantOwnerDenied:true});
  assert.deepEqual(find('ingress'),{notPublished:404,hostMismatch:421,noStore:true});
  assert.deepEqual(find('result'),{lifecycleRevisions:4,immutablePublicVersions:2,allTenColumns:true,
    foreignSiteAbsent:true,privateDraftNeverPublished:true,hiddenProjects:true});
  const released=lines.filter(row=>row.kind==='release').map(row=>row.data);
  assert.deepEqual(released.map(row=>row.revision),[1,2,3,4]);
  assert.equal(new Set(released.map(row=>row.requestId)).size,4);
  for(const {requestId} of released)assert.ok(lines.some(row=>row.kind==='worker-write'
    &&row.data.requestId===requestId&&row.data.state==='persisted'&&/^[a-f0-9]{64}$/.test(row.data.digest)));
  const browsers=lines.filter(row=>row.kind==='browser').map(row=>row.data);
  assert.deepEqual(browsers.map(({kind,action,requestId})=>({kind,action,requestId})),[
    {kind:'chrome',action:'publish',requestId:released[0].requestId},
    {kind:'safari',action:'withdraw',requestId:released[2].requestId},
  ]);
  assert.equal(lines.at(-1)?.kind,'retirement');
  const cleanup=lines.at(-1).data;
  assert.ok(cleanup.verified&&cleanup.targetRemoved&&cleanup.checks.foundation.verified&&cleanup.checks.listeners);
  assert.equal(cleanup.checks.source.sessions,0);
  assert.equal(cleanup.checks.source.refreshTokens,0);
  assert.equal(cleanup.checks.source.grants,0);
  return {browsers,cleanup,usage:cleanup.usage};
}

export function bindJ6Screenshots(evidencePath,run){
  const directory=join(dirname(evidencePath),run+'-screenshots');
  checkJ6PrivateDirectory(directory);
  return ['chrome-j6-native-chrome-publish.png','safari-j6-native-safari-withdraw.png'].map(name=>{
    const bytes=checkedFile(join(directory,name));
    assert.ok(bytes.length>8&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','J6_A_SCREENSHOT');
    return {name,bytes:bytes.length,sha256:sha256(bytes)};
  });
}
