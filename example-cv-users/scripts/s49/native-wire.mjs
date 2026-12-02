import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {request as unixRequest} from 'node:http';
import {uuid} from '../../lib/business/protocol.mjs';
import {s49Issuer,s49Project} from './grant-bootstrap.mjs';
import {approvedShareRunName} from '../s411-share/run-label.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j6NativeTarget} from '../j6/native-target.mjs';

const authPaths=new Map([
  ['/.well-known/jwks.json',{method:'GET',label:'jwks'}],
  ['/user',{method:'GET',label:'user'}],
  ['/token?grant_type=password',{method:'POST',label:'password',category:'passwordLogins'}],
  ['/logout?scope=local',{method:'POST',label:'logout'}],
  ['/admin/users',{method:'POST',label:'fixture_account'}],
]);
const bootstrapRpc=new Set([
  'create_site','apply_business_grant','s49_file_authority','s49_file_ready','s49_claim_upload','s49_file_reference','s49_file_read_lease',
]);
const maximumRpcBytes=128*1024;

export function createS49AuthWire({origin,adminToken,budget,j4Run,assertListener,j4Accounts,j5Run,j5Accounts,j6aRun,j6aAccounts}){
  assert.ok([j4Run,j5Run,j6aRun].filter(run=>run!==undefined).length<=1,'NATIVE_AUTH_SOURCE_PROFILE');
  if(j4Run!==undefined){
    assert.match(j4Run,/^j4-[a-f0-9]{16}$/,'J4_SOURCE_AUTH_RUN');
    assert.equal(origin,'http://127.0.0.1:19442','J4_SOURCE_AUTH_ORIGIN');
    assert.equal(typeof assertListener,'function','J4_SOURCE_AUTH_LISTENER');
  }
  if(j5Run!==undefined){
    assert.equal(origin,'http://127.0.0.1:'+j5NativeTarget(j5Run).authPort,'J5_SOURCE_AUTH_ORIGIN');
    assert.equal(typeof assertListener,'function','J5_SOURCE_AUTH_LISTENER');
  }
  if(j6aRun!==undefined){
    assert.equal(origin,'http://127.0.0.1:'+j6NativeTarget(j6aRun).authPort,'J6_A_SOURCE_AUTH_ORIGIN');
    assert.equal(typeof assertListener,'function','J6_A_SOURCE_AUTH_LISTENER');
  }
  assert.ok(j4Accounts===undefined||j4Run!==undefined,'J4_SOURCE_AUTH_ACCOUNT_SCOPE');
  assert.ok(j5Accounts===undefined||j5Run!==undefined,'J5_SOURCE_AUTH_ACCOUNT_SCOPE');
  assert.ok(j6aAccounts===undefined||j6aRun!==undefined,'J6_A_SOURCE_AUTH_ACCOUNT_SCOPE');
  const sourceRun=j4Run??j5Run??j6aRun;
  const fixedAccounts=j4Accounts??j5Accounts??j6aAccounts;
  const readerSlot=j6aRun?.startsWith('j6-c-')?'pdf-reader':j6aRun?.startsWith('j6-b-')?'media-reader':null;
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/);
  const fixedOrigin=new URL(s49Issuer).origin;
  const publishableKey='sb_publishable_'+randomBytes(24).toString('hex');
  const accounts=new Map();
  const captures=new Map();
  const reservedPasswords=new Set();
  const shareAccountSwitches=new Set();
  async function createAccount(slot){
    const email=(sourceRun??s49Project)+'-'+slot+'@example.invalid';
    assert.ok(!accounts.has(email));
    const password='S49-'+randomBytes(24).toString('base64url');
    const fixed=fixedAccounts?.[slot];
    if(fixedAccounts)assert.ok(fixed?.email===email&&uuid(fixed.uid),'NATIVE_SOURCE_AUTH_ACCOUNT_BINDING');
    const response=await wire('/admin/users',{token:adminToken(),body:{email,password,email_confirm:true,
      ...(fixed?{id:fixed.uid}:{})}});
    assert.equal(response.status,200);
    const user=await response.json();
    assert.ok(uuid(user.id)&&user.email===email&&!user.is_anonymous);
    if(fixed)assert.equal(user.id,fixed.uid,'J4_SOURCE_AUTH_RETURNED_UID');
    const account={slot,uid:user.id,email,password};
    accounts.set(email,account);
    return account;
  }
  async function wire(path,{token,body}={}){
    const rule=authPaths.get(path);
    assert.ok(rule,'Unexpected GoTrue path');
    assertListener?.();
    budget.http('auth',rule.label,...(rule.category?[rule.category]:[]));
    return fetch(origin+path,{method:rule.method,redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store',
      headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
  }
  async function password(body){
    const account=accounts.get(body?.email);
    assert.ok(account&&account.password===body.password,'Only these disposable accounts may log in');
    assert.ok(!reservedPasswords.has(body.email),'The same fixture password attempt was already sent');
    reservedPasswords.add(body.email);
    const response=await wire('/token?grant_type=password',{body});
    if(response.ok){
      const reply=await response.clone().json();
      assert.equal(reply.user.id,account.uid);
      assert.match(reply.access_token,/^[\w-]+[.][\w-]+[.][\w-]+$/);
      captures.set(account.email,reply.access_token);
    }
    return response;
  }
  return {
    publishableKey,
    async createAccounts(){
      assert.equal(accounts.size,0);
      for(const slot of ['alice','bob','worker'])await createAccount(slot);
      return Object.fromEntries([...accounts.values()].map(record=>[record.slot,record]));
    },
    async loginMediaReader(){
      assert.ok(readerSlot&&accounts.size===3&&captures.size===3,
        readerSlot==='pdf-reader'?'J6_C_MEDIA_LOGIN_SCOPE':'J6_B_MEDIA_LOGIN_SCOPE');
      const {uid,email,password:secret}=await createAccount(readerSlot);
      const response=await password({email,password:secret});
      assert.equal(response.status,200,'J6_B_MEDIA_LOGIN');
      await response.body?.cancel();
      return {uid,token:captures.get(email)};
    },
    async loginShareReader(){
      assert.equal(sourceRun,undefined);
      assert.match(s49Project,approvedShareRunName);
      assert.equal(accounts.size,3);
      const {email,password:secret,uid}=await createAccount('pdf-reader');
      const response=await password({email,password:secret});
      assert.equal(response.status,200);
      await response.body?.cancel();
      return {uid,token:captures.get(email)};
    },
    permitShareAccountSwitch(browser='chrome'){
      assert.equal(sourceRun,undefined);
      assert.match(s49Project,/^s411-share-(?:acceptance-r0[12]|reauth-r01)$/);
      assert.ok(browser==='chrome'||browser==='safari'&&s49Project==='s411-share-reauth-r01');
      assert.ok(!shareAccountSwitches.has(browser));
      assert.equal(accounts.size,4);
      const bob=[...accounts.values()].find(account=>account.slot==='bob');
      assert.ok(bob&&captures.has(bob.email)&&reservedPasswords.delete(bob.email));
      shareAccountSwitches.add(browser);
    },
    async workerLogin(record){
      assert.equal(record.slot,'worker');
      const response=await password({email:record.email,password:record.password});
      assert.equal(response.status,200);
      await response.body?.cancel();
      return captures.get(record.email);
    },
    ownerToken(email){return captures.get(email);},
    async readUser(token){
      const response=await wire('/user',{token});
      assert.equal(response.status,200,'Native GoTrue /user');
      return response.json();
    },
    async fromWorker(request){
      const url=new URL(request.url);
      const path=url.pathname.slice('/auth/v1'.length)+url.search;
      assert.ok(url.origin===fixedOrigin&&url.pathname.startsWith('/auth/v1/')&&request.headers.get('apikey')===publishableKey);
      const rule=authPaths.get(path);
      assert.ok(rule&&rule.label!=='fixture_account'&&request.method===rule.method);
      if(rule.label==='password')return password(await request.json());
      const token=request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
      return wire(path,{token});
    },
    clear(){
      accounts.clear();
      captures.clear();
      reservedPasswords.clear();
    },
  };
}

export function createS49BootstrapRpc({socketPath,budget,observed}){
  return async function rpc(name,token,args){
    assert.ok(bootstrapRpc.has(name),'Unexpected setup RPC');
    assert.match(token,/^[\w-]+[.][\w-]+[.][\w-]+$/);
    const writing=name==='s49_claim_upload'||name==='s49_file_reference';
    budget.http('postgrest',name,...(writing?['operationEntrances']:[]));
    return callRpc({socketPath,name,token,args,observed});
  };
}

function callRpc({socketPath,name,token,args,observed,maximum=maximumRpcBytes}){
  const body=JSON.stringify(args);
  return new Promise((resolve,reject)=>{
    const connection=unixRequest({socketPath,path:'/rpc/'+name,method:'POST',agent:false,signal:AbortSignal.timeout(5000),
        headers:{authorization:'Bearer '+token,'content-profile':'site_api',accept:'application/json',
          'content-type':'application/json','content-length':Buffer.byteLength(body),'cache-control':'no-store'}},
      async response=>{
        try{
          const parts=[];
          let size=0;
          for await(const part of response){
            size+=part.length;
            if(size>maximum)throw Error('S49_RPC_RESPONSE_TOO_LARGE');
            parts.push(part);
          }
          assert.ok(response.complete);
          const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
          const code=typeof value.code==='string'&&/^(?:PGRST[0-9]+|[A-Z0-9]{5})$/.test(value.code)?value.code:undefined;
          observed({rpc:name,status:response.statusCode,code});
          resolve({status:response.statusCode,value});
        }catch(error){reject(error);}
      });
      connection.once('error',reject);
      connection.end(body);
  });
}

export function createS49ShareCheckRpc({socketPath,budget,observed}){
  assert.match(s49Project,approvedShareRunName);
  return async (name,token,args)=>{
    assert.ok(['s410_read_history','s411_owner_publication','s411_share_owner'].includes(name));
    assert.match(token,/^[\w-]+[.][\w-]+[.][\w-]+$/);
    budget.http('postgrest',name,...(name==='s411_share_owner'&&['receipt','settle'].includes(args.view_key)?['originalKeyReads']:[]));
    return callRpc({socketPath,name,token,args,observed,maximum:1_600_000});
  };
}

const textEndpoints=new Map([
  ['https://users.draft.example.invalid',new Set(['get_my_site','read_introduction'])],
  ['https://users.resume.example.invalid',new Set(['get_my_site','read_resume_text','read_my_resume_text','save_resume_text',
    'read_resume_text_operation','read_resume_text_preview'])],
]);

export function createS49TextWire({socketPath,budget,observed,onWrite}){
  return async request=>{
    const url=new URL(request.url);
    const command=url.pathname.match(/^\/rpc\/([a-z_]+)$/)?.[1];
    const token=request.headers.get('authorization')?.match(/^Bearer ([\w-]+[.][\w-]+[.][\w-]+)$/)?.[1];
    const writing=command==='save_resume_text';
    const reconciling=command==='read_resume_text_operation';
    if(request.method!=='POST'||url.search||!textEndpoints.get(url.origin)?.has(command)||!token||
      request.headers.get('content-type')!=='application/json')
      return Response.json({code:'42501'},{status:403});
    const args=await request.json();
    if(writing&&args?.input?.section!=='projects'||reconciling&&args?.section_key!=='projects')
      return Response.json({code:'42501'},{status:403});
    budget.http('postgrest',command,...(writing?['operationEntrances','explicitProjectSaves']:reconciling?['originalKeyReads']:[]));
    const settle=writing?onWrite(args):undefined;
    const native=await callRpc({socketPath,name:'s49_private_text',token,args:{command,args},
      maximum:command==='read_resume_text_preview'?2_000_000:210_000,
      observed:entry=>observed({...entry,rpc:command})});
    settle?.(native);
    return Response.json(native.value,{status:native.status});
  };
}
