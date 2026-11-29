import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import test from 'node:test';
import {s49Issuer,s49Project} from '../scripts/s49/grant-bootstrap.mjs';
import {nativeQualification} from '../scripts/s49/native-qualification.mjs';

const keyPair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const jwk={...keyPair.publicKey.export({format:'jwk'}),kid:'native-qualification-rehearsal'};
function session(){
  const uid=randomUUID(),sid=randomUUID(),now=Math.floor(Date.now()/1000);
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload=encode({iss:s49Issuer,aud:'authenticated',role:'authenticated',sub:uid,session_id:sid,
    exp:now+1800,is_anonymous:false,amr:[{method:'password'}]});
  const message=encode({alg:'ES256',kid:jwk.kid})+'.'+payload;
  const signature=sign('sha256',Buffer.from(message),{key:keyPair.privateKey,dsaEncoding:'ieee-p1363'});
  return {uid,sid,token:message+'.'+signature.toString('base64url')};
}

test('qualification checks three credentials and preserves the native Owner site and Grant sequence',async()=>{
  const accounts=Array.from({length:3},session);
  let expiry;
  const sites=new Map(),grants=new Map(),calls=[];
  const adapter=nativeQualification({
    jwk,
    readUser(token){
      const account=accounts.find(actor=>actor.token===token);
      return {id:account.uid,is_anonymous:false,email_confirmed_at:'2026-01-01T00:00:00.000Z'};
    },
    sql(query,role){
      if(role){
        assert.equal(role,'ecv_s3_registration_login');
        const [,raw]=/register_business_ticket\('(.+)'::jsonb\)/.exec(query);
        const proof=JSON.parse(raw);
        assert.equal(proof.project,s49Project);
        assert.ok(proof.expires_at-proof.issued_at<=60);
        assert.ok(sites.has(proof.uid));
        assert.ok(!grants.has(proof.uid));
        grants.set(proof.uid,proof);
        calls.push('register');
        return 't';
      }
      if(query.startsWith('BEGIN')){
        expiry=Number([...query.matchAll(/to_timestamp\((\d+)\)/g)].at(-1)[1]);
        assert.match(query,/NOT proof_verifier_ready/);
        assert.match(query,/INSERT INTO s49_bootstrap.scopes/);
        calls.push('configure');
      }else if(query.startsWith('ALTER ROLE'))calls.push('close');
      else assert.match(query,/NOT rolcanlogin/);
      return 't';
    },
    rpc(name,token,data){
      const {uid,sid}=accounts.find(actor=>actor.token===token);
      if(name==='create_site'){
        assert.ok(!sites.has(uid));
        assert.match(data.input.slug,/^s49-acceptance-(alice|bob)$/);
        const site_id=randomUUID();
        sites.set(uid,site_id);
        calls.push('site');
        return {status:200,value:{site_id,persisted:true,request_id:data.input.request_id}};
      }
      assert.equal(name,'apply_business_grant');
      assert.deepEqual(data.envelope.proof,grants.get(uid));
      assert.equal(data.envelope.proof.session_id,sid);
      calls.push('issue');
      return {status:200,value:{grant_id:randomUUID(),status:'active',expires_at:new Date(expiry*1000).toISOString()}};
    },
    admitGrant:()=>calls.push('count grant'),
    admitGeneration:()=>calls.push('count generation'),
  });
  const result=await adapter.issue({ownerTokens:accounts.slice(0,2).map(x=>x.token),workerToken:accounts[2].token,runId:randomUUID()});
  adapter.closeRegistrar();
  assert.deepEqual(result.owners.map(x=>[x.uid,x.sid,x.siteId]),accounts.slice(0,2).map(x=>[x.uid,x.sid,sites.get(x.uid)]));
  assert.deepEqual(result.worker,{uid:accounts[2].uid,sid:accounts[2].sid});
  assert.deepEqual(calls,['count generation','configure','site','count grant','register','issue',
    'site','count grant','register','issue','close']);
});

test('rejects before setup when one actual JWT signature verification fails',async()=>{
  const accounts=Array.from({length:3},session);
  const [header,payload]=accounts[2].token.split('.');
  const denied=nativeQualification({
    jwk,readUser:token=>({id:accounts.find(x=>x.token===token)?.uid}),
    sql:()=>assert.fail('no qualification setup'),rpc:()=>assert.fail('no qualification operation'),
    admitGrant:()=>assert.fail('no grant'),admitGeneration:()=>assert.fail('no generation'),
  });
  await assert.rejects(denied.issue({ownerTokens:accounts.slice(0,2).map(x=>x.token),workerToken:header+'.'+payload+'.'+Buffer.alloc(64).toString('base64url'),
    runId:randomUUID()}));
});
