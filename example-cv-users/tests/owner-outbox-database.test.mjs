import assert from 'node:assert/strict';
import test from 'node:test';
import {TARGET} from '../lib/config.ts';
import {resolveOutboxRecipientQuery,resolveOutboxSenderQuery} from '../lib/publication/owner-outbox-database.node.mjs';

const directHost='db.'+TARGET+'.supabase.co';
const pooler='aws-0-ap-southeast-1.pooler.supabase.com';
const query='SELECT site_private.example_operation($1) AS result';
const output=[{result:true}];

function fixture({authorized=true,commit=async()=>({command:'COMMIT'}),host=directHost}={}){
  const history=[];
  class Client {
    constructor(options){
      history.push({options});
    }
    on(event){assert.equal(event,'error');}
    async connect(){history.push('connect');}
    async query(sql,values){
      if(sql.startsWith('SELECT current_database()')){
        assert.match(sql,/current_user=session_user/);
        assert.match(sql,/set_config\('lock_timeout',\$2,true\)/);
        history.push({identity:values});
        return {rows:[{authorized}]};
      }
      if(sql===query){
        history.push({values});
        return {command:'SELECT',rows:output};
      }
      history.push(sql);
      if(sql==='COMMIT')return commit();
      assert.equal(sql,'BEGIN');
    }
    async end(){history.push('end');}
  }
  return {history,config:{Client,host,ca:'fixture CA',readPassword:()=>assert.fail('fixture has no password challenge'),timeoutMs:2000}};
}

test('sender and receipt use distinct roles and return rows after the server acknowledges commit',async()=>{
  for(const [resolve,role,host] of [
    [resolveOutboxSenderQuery,'ecv_owner_outbox_login',directHost],
    [resolveOutboxRecipientQuery,'ecv_owner_invalidation_login',pooler],
  ]){
    const committed=Promise.withResolvers();
    const atCommit=Promise.withResolvers();
    const f=fixture({host,commit(){
      atCommit.resolve();
      return committed.promise;
    }});
    const database=resolve(undefined,f.config);
    const pending=database(query,[14]);
    await atCommit.promise;
    const [{options},...sequence]=f.history;
    assert.deepEqual(sequence,['connect','BEGIN',{identity:[role,'2000']},{values:[14]},'COMMIT']);
    assert.equal(options.user,host===directHost?role:role+'.'+TARGET);
    assert.equal(options.port,5432);
    assert.deepEqual(options.ssl,{ca:f.config.ca,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2'});
    committed.resolve({command:'COMMIT'});
    assert.deepEqual(await pending,output);
    assert.equal(f.history.at(-1),'end');
  }
});

test('wrong backend identity closes before calling the business statement',async()=>{
  const f=fixture({authorized:false});
  const database=resolveOutboxRecipientQuery(undefined,f.config);
  await assert.rejects(database(query,[14]),/OUTBOX_DATABASE_IDENTITY/);
  assert.deepEqual(f.history.slice(1),['connect','BEGIN',{identity:['ecv_owner_invalidation_login','2000']},'end']);
});

test('missing commit, cancellation and ambiguous startup options cannot acknowledge an operation',async()=>{
  const rolledBack=fixture({commit:async()=>({command:'ROLLBACK'})});
  await assert.rejects(resolveOutboxSenderQuery(undefined,rolledBack.config)(query,[14]),/OUTBOX_DATABASE_UNKNOWN/);
  assert.equal(rolledBack.history.at(-1),'end');

  const controller=new AbortController(),atCommit=Promise.withResolvers(),pendingCommit=Promise.withResolvers();
  const aborted=fixture({commit(){
    atCommit.resolve();
    return pendingCommit.promise;
  }});
  const pending=resolveOutboxRecipientQuery(undefined,aborted.config)(query,[14],controller.signal);
  await atCommit.promise;
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  pendingCommit.resolve({command:'COMMIT'});
  assert.equal(aborted.history.at(-1),'end');
  assert.equal(aborted.history.filter(step=>step==='COMMIT').length,1);
  assert.throws(()=>resolveOutboxRecipientQuery(()=>{},aborted.config),/OUTBOX_DATABASE_NOT_CONFIGURED/);
  assert.throws(()=>resolveOutboxSenderQuery(undefined,{...aborted.config,host:'outside.example.invalid'}),/OUTBOX_DATABASE_NOT_CONFIGURED/);
});
