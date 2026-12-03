import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import test from 'node:test';
import {handleOwnerAiRpc,startOwnerAiRpcService} from '../lib/ai/owner-repository.node.mjs';
import {ownerAiMeter,ownerAiOrigin,ownerAiRoutine} from '../lib/ai/owner-wire.ts';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {createIdentityAdapter} from '../lib/business/identity.mjs';
import {TARGET} from '../lib/config.ts';

const issuer='https://'+TARGET+'.supabase.co/auth/v1';
const route='/rpc/'+ownerAiRoutine;
const host=new URL(ownerAiOrigin).host;
const bearer='Bearer c3ludGhldGlj.bG9jYWw.cHJvb2Y';
const pin=Array(32).fill('AC').join(':');

function fixture(){
  const uid=crypto.randomUUID(),sid=crypto.randomUUID();
  const requestId=crypto.randomUUID(),permit=crypto.randomUUID(),fingerprint='a'.repeat(64);
  const binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin:ownerAiOrigin,registrarHost:host});
  const identity=createIdentityAdapter({issuer,clock:()=>500,auth:{
    async getClaims(token){
      assert.equal('Bearer '+token,bearer);
      return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',sub:uid,session_id:sid,
        exp:501,is_anonymous:false,amr:[{method:'password'}]}}};
    },
    async getUser(){
      return {data:{user:{id:uid,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false}}};
    },
  }});
  const calls=[];
  const input={resolve:{requestId,fingerprint},reserve:{requestId,fingerprint,binding:null,mode:'refine',meter:ownerAiMeter},
    finish:{requestId,fingerprint,permit,state:'complete',inputTokens:100,outputTokens:50,meter:ownerAiMeter}};
  const replies={reserve:{state:'reserved',permit,meter:ownerAiMeter},finish:{state:'settled'},resolve:{state:'complete',requestId}};
  const options={binding,identity,peerFingerprint:pin,trustedFingerprint:pin,signal:new AbortController().signal,
    openUnixRequest(config,receive){
      assert.equal(config.socketPath,binding.socketPath);
      assert.equal(config.path,route);
      assert.equal(config.method,'POST');
      assert.equal(config.headers.authorization,bearer);
      assert.equal(config.headers['Content-Profile'],'site_api');
      assert.equal(config.headers['Accept-Profile'],'site_api');
      assert.ok(!('cf-worker' in config.headers));
      const request=new EventEmitter();
      request.end=body=>{
        const envelope=JSON.parse(body);
        calls.push(envelope);
        const reply=replies[envelope.action];
        receive(Object.assign(Readable.from([Buffer.from(JSON.stringify(reply))]),{
          complete:true,statusCode:200,headers:{'content-type':'application/json'},
        }));
      };
      return request;
    },
  };
  return {calls,input,replies,options,async send(action,{args=input[action],url=route,peer=pin,extras=[],method='POST'}={}){
    const body=Buffer.from(JSON.stringify({action,args}));
    const req=Object.assign(Readable.from([body]),{method,url,complete:true,
      rawHeaders:['Host',host,'Authorization',bearer,'Content-Type','application/json','CF-Worker','synthetic.invalid',...extras],
    });
    return handleOwnerAiRpc(req,{...options,peerFingerprint:peer});
  }};
}

test('dedicated AI gateway forwards only the fixed Owner ledger RPC and original bearer',async()=>{
  const f=fixture();
  for(const action of ['reserve','finish','resolve'])
    assert.deepEqual(await f.send(action),{status:200,json:f.replies[action]});
  assert.deepEqual(f.calls,['reserve','finish','resolve'].map(action=>({action,args:f.input[action]})));
});

test('unexpected gateway route, caller, or command is rejected before the ledger',async()=>{
  const f=fixture();
  assert.equal((await f.send('reserve',{url:'/rpc/create_site'})).status,404);
  assert.equal((await f.send('resolve',{method:'GET'})).status,404);
  assert.equal((await f.send('reserve',{peer:'other'})).status,403);
  assert.equal((await f.send('reserve',{extras:['Cookie','secret=synthetic']})).status,400);
  assert.equal((await f.send('reserve',{args:{...f.input.reserve,body:'sample text'}})).status,400);
  assert.equal((await f.send('finish',{args:{...f.input.finish,inputTokens:30_001}})).status,400);
  assert.equal((await f.send('finish',{args:{...f.input.finish,state:'failed'}})).status,400);
  assert.equal((await f.send('receipt',{args:f.input.resolve})).status,400);
  assert.deepEqual(f.calls,[]);
  await assert.rejects(startOwnerAiRpcService({...f.options,enabled:false}),{code:'NOT_CONFIGURED'});
});

test('gateway exposes only valid receipt shapes and never returns upstream details',async()=>{
  const f=fixture();
  f.replies.resolve={...f.replies.resolve,requestId:crypto.randomUUID()};
  assert.deepEqual(await f.send('resolve'),{status:503,json:{code:'RESULT_UNKNOWN'}});
  f.replies.reserve={...f.replies.reserve,meter:'other'};
  assert.deepEqual(await f.send('reserve'),{status:503,json:{code:'RESULT_UNKNOWN'}});
  f.replies.finish={...f.replies.finish,details:'internal'};
  assert.deepEqual(await f.send('finish'),{status:503,json:{code:'RESULT_UNKNOWN'}});
});
