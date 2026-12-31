import assert from 'node:assert/strict'
import {mkdtempSync}from'node:fs'
import {tmpdir}from'node:os'
import {join}from'node:path'
import {trialOrg as org}from'../../lib/recruitment-review/trial.mjs'
import {fixture}from'./fixture.mjs'
import {setup}from'./worker.mjs'

export async function room(t){
 const f=await fixture(t)
 await f.open()
 const accounts={}
 for(const tag of ['synthetic-owner','synthetic-hr','independent','other'])accounts[tag]=(await f.account(tag)).id
 const plan={org,owner:accounts['synthetic-owner'],hr:accounts['synthetic-hr'],reviewer:accounts.independent,
  requests:12,hold:10,cap:120,until:Date.now()+3600000,mode:'simulated'}
 const dir=mkdtempSync(join(tmpdir(),'ecv-synthetic-room-'))
 const boot=()=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan})
 const app=await boot()
 const owner=await app.session('synthetic-owner',false),hr=await app.session('synthetic-hr',false)
 const other=await app.session('other',false),review=await app.session('independent',false)
 const api=async(me,cmd,status=200)=>{
  const r=await me.visit('/api/recruitment',cmd)
  assert.equal(r.status,status,[cmd.op,cmd.action,cmd.task].join(' '))
  assert.match(r.headers.get('cache-control'),/no-store/)
  return r.json()
 }
 const action=async(me,kind='status',status,observed)=>{
  const c={op:'trialReview',org,action:kind}
  if(observed)Object.assign(c,{expected:observed.version,confirmed:true,stamp:observed.stamp})
  return api(me,c,status)
 }
 const submit=await action(owner)
 assert.equal(submit.certified,false)
 assert.equal(submit.state,'unreviewed')
 await action(other,'status',403)
 await action(review,'status',403)
 await f.sql(`INSERT INTO cv_recruit.staff VALUES('${accounts.independent}','review',now()+interval '1 hour')`)
 const pending=await action(owner,'submit',200,submit)
 assert.equal(pending.state,'submitted')
 await action(owner,'grant',403,pending)
 await action(hr,'grant',403,pending)
 await action(review,'grant',422,{...pending,stamp:'outdated'})
 const approved=await action(review,'grant',200,pending)
 assert.equal(approved.state,'test_only')
 assert.equal(approved.certified,false)
 assert.deepEqual(await f.post('synthetic-owner',{op:'organizations',page:0}),[])
 return {app,f,api,boot,action,owner,hr,review,other,approved}
}
