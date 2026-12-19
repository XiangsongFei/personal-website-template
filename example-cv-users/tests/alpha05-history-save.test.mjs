import assert from 'node:assert/strict';
import test from 'node:test';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {emptyTextContent,resumeTextPath,textCommand} from '../lib/editor/resume-text.ts';
import {privateTextHistoryPath} from '../lib/history/v41-contract.ts';
import {managedMode,managedOrigin} from '../lib/site/managed-product.ts';
import {env,setup} from './fixtures/product-text.mjs';

test('compiled Worker: bilingual history, restore, save and fresh login; isolated RPC fixture', async t=>{
  const key=randomBytes(32).toString('hex');
  const versions=new Map();
  const dispatches=[];
  const f=await setup(t,Date.now,{bindings:{...env,USERS_PRODUCT_TEXT_MODE:managedMode,
    USERS_PRODUCT_RPC_SECRET:key,USERS_PRIVATE_TEXT_HISTORY:'private-text-v1'},
    async invoke(req,auth,operation){
      assert.equal(req.url,managedOrigin+'/rest/v1/rpc/ecv_account_text_v1');
      const {payload,proof}=await req.json();
      assert.equal(proof,createHmac('sha256',key).update(payload).digest('hex'));
      const {uid,sid,op,args}=JSON.parse(payload),actor=auth.principal(req);
      assert.equal(uid,actor.id);assert.equal(sid,actor.sid);
      dispatches.push(op);
      const call=(name,input)=>operation(new Request('https://users.resume.example.invalid/rpc/'+name,
        {method:'POST',headers:req.headers,body:JSON.stringify(input)}),'/rpc/'+name);
      async function save(input){
        const response=await call('save_resume_text',{input,canonical:JSON.stringify(input)});
        if(response.ok){
          const {snapshot}=await response.clone().json();
          const rows=versions.get(uid)??new Map();
          rows.set(snapshot.revision,snapshot.content);versions.set(uid,rows);
        }
        return response;
      }
      if(op==='save_resume_text')return save(args.input);
      if(op!=='private_text_history')return call(op,args);
      const {target:siteId,section,operation:verb,source_revision:revision,basis,request_id:requestId}=args;
      if(!f.allowed.has(sid)||f.sites.get(uid)!==siteId)return Response.json({code:'42501'},{status:403});
      const rows=versions.get(uid),content=rows.get(revision);
      const base={siteId,section};
      if(verb==='list')return Response.json({...base,items:[...rows.keys()].reverse()
        .map(revision=>({revision,savedAt:'2026-12-17T12:00:00Z'})),next:null});
      if(verb==='compare'){
        const entry=[...rows].at(-1);
        return Response.json({...base,revision,content,currentRevision:entry[0],currentContent:entry[1]});
      }
      assert.equal(verb,'restore');
      const response=await save(textCommand({siteId,section,requestId,expectedRevision:basis,content}));
      if(!response.ok)return response;
      const {snapshot}=await response.json();
      return Response.json({...base,state:'restored',requestId,sourceRevision:revision,revision:snapshot.revision});
    }});
  const a=f.client(), b=f.client(),email='user-a@example.invalid';
  await a.login(email);await b.login('user-b@example.invalid');
  const read=async c=>{const r=await c.visit(resumeTextPath+'/profile');assert.equal(r.status,200);return r.json();};
  const {siteId}=await read(a);
  const save=async (en,zh,expectedRevision)=>{
    const content=emptyTextContent('profile');
    content.translations.en.name=en;content.translations.zh.name=zh;
    const r=await a.visit(resumeTextPath+'/save',textCommand({siteId,section:'profile',requestId:randomUUID(),
      expectedRevision,content}));assert.equal(r.status,200,await r.clone().text());
    return content;
  };
  const old=await save('First','第一版',0),newer=await save('Second','第二版',1);
  const history=(who,operation,params={})=>who.visit(privateTextHistoryPath,
    {target:siteId,section:'profile',operation,source_revision:null,basis:null,request_id:null,...params});
  const compare=await (await history(a,'compare',{source_revision:1})).json();
  assert.deepEqual(compare.content,old);assert.deepEqual(compare.currentContent,newer);
  assert.equal((await history(b,'compare',{source_revision:1})).status,403);
  const restore={source_revision:1,basis:2,request_id:randomUUID()};
  assert.equal((await history(b,'restore',restore)).status,403);
  const success=await history(a,'restore',restore);assert.equal(success.status,200,await success.clone().text());
  assert.equal((await success.json()).revision,3);
  const current=await read(a);assert.equal(current.revision,3);assert.deepEqual(current.content,old);
  assert.equal((await history(a,'restore',{...restore,request_id:randomUUID()})).status,409);
  assert.deepEqual((await read(a)).content,old);
  const list=await (await history(a,'list')).json();assert.deepEqual(list.items.map(row=>row.revision),[3,2,1]);
  assert.deepEqual((await (await history(a,'compare',{source_revision:2})).json()).content,newer);
  const final=await save('Edited after restore','恢复后编辑',3);
  assert.equal((await a.visit('/api/account/logout',{})).status,200);
  const fresh=f.client();await fresh.login(email);
  const latest=await read(fresh);assert.equal(latest.revision,4);assert.deepEqual(latest.content,final);
  assert.equal(f.db.writes,4);
  assert.ok(!dispatches.some(x=>/publish|withdraw/.test(x)));
});
