import assert from 'node:assert/strict';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {j5NativeTarget} from './native-target.mjs';
import {j5NativeSignatures} from './native-rpc.mjs';

const nativeNames=j5NativeSignatures.map(signature=>signature.split('(')[0].slice('site_api.'.length));
const states=['dispatching','acknowledged','rejected','UNKNOWN','persisted','not-dispatched'];
const keys=['native','siteId','uid','sid','requestId','wireSHA256','state'];

function openJournal({directory,run,suffix}){
  j5NativeTarget(run);
  assert.ok(isAbsolute(directory)&&realpathSync(directory)===directory,'J5_RPC_JOURNAL_DIRECTORY');
  const info=lstatSync(directory);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700,'J5_RPC_JOURNAL_DIRECTORY');
  const path=join(directory,run+suffix+'.jsonl');
  const descriptor=openSync(path,'ax',0o600);
  try{
    const parent=openSync(directory,'r');
    try{fsyncSync(parent);}
    finally{closeSync(parent);}
  }catch(error){
    closeSync(descriptor);
    throw error;
  }
  let sequence=0,closed=false,failed=false;
  return {
    path,
    append(event){
      assert.ok(!closed&&!failed,'J5_RPC_JOURNAL_UNAVAILABLE');
      try{
        writeFileSync(descriptor,JSON.stringify({run,sequence:sequence+1,...event})+'\n');
        fsyncSync(descriptor);
        sequence++;
      }catch(error){
        failed=true;
        throw error;
      }
    },
    close(){
      if(!closed){closed=true;closeSync(descriptor);}
    },
  };
}

export function openJ5RpcJournal(options){
  const journal=openJournal({...options,suffix:'-rpc'});
  return {
    path:journal.path,
    close:journal.close,
    record(event){
      assert.ok(event&&nativeNames.includes(event.native)&&states.includes(event.state),'J5_RPC_JOURNAL_EVENT');
      const expected=['acknowledged','rejected'].includes(event.state)?[...keys,'status']:keys;
      assert.deepEqual(Object.keys(event).sort(),[...expected].sort(),'J5_RPC_JOURNAL_EVENT_FIELDS');
      assert.ok(['siteId','uid','sid','requestId'].every(field=>uuid(event[field]))&&
        /^[a-f0-9]{64}$/.test(event.wireSHA256),'J5_RPC_JOURNAL_ORIGINAL_SCOPE');
      assert.ok(event.status===undefined||Number.isInteger(event.status)&&event.status>=200&&event.status<=599,
        'J5_RPC_JOURNAL_STATUS');
      journal.append(event);
    },
  };
}

// A second append-only stream binds fixture authorities, prior file intents,
// baseline effects, screen evidence and teardown to the same run.
export function openJ5SceneJournal(options){
  const journal=openJournal({...options,suffix:'-scene'});
  const admissible=new Set(['foundation','qualification','file','baseline','workspace','retirement','usage']);
  return {
    path:journal.path,
    close:journal.close,
    record(kind,evidence){
      assert.ok(admissible.has(kind)&&evidence&&typeof evidence==='object'&&!Array.isArray(evidence),'J5_SCENE_JOURNAL_EVENT');
      const raw=JSON.stringify(evidence);
      assert.ok(!/"(?:authorization|cookie|password|access_token|refresh_token|ownerTokens|workerToken|token_digest|token)":/i.test(raw)
        &&!/[\w-]{24,}\.[\w-]{25,}\.[\w-]{30,}/.test(raw),'J5_SCENE_JOURNAL_SENSITIVE');
      journal.append({kind,evidence});
    },
  };
}
