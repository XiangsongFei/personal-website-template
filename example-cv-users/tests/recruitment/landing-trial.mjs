// Only the synthetic applicant. Expiry is injected through fixture plans.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {trialOrg} from '../../lib/recruitment-review/trial.mjs'
import {fixture} from './fixture.mjs'
import {setup} from './worker.mjs'
import {reviewerSQL} from '../../scripts/trial/eligibility.mjs'

test('dedicated applicant keeps an enterprise destination independent of the reviewer clock',{timeout:170000},async t=>{
 const f=await fixture(t)
 await f.open()
 const owner=await f.account('owner'),judge=await f.account('judge')
 await f.account('other')
 const dir=mkdtempSync(join(tmpdir(),'ecv-landing-'))
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'))
 const now=Date.now()
 const appointment=randomUUID()
 for(const [state,until,expiresAt] of [['active',now+3600000,now+600000],
    ['reviewer expired',now+3600000,now-1000],['trial expired',now-1000,now-2000]]){
  const plan={org:trialOrg,owner:owner.id,mode:'simulated',until,cap:120,requests:12,hold:10,
     simulatedReviewer:{id:judge.id,appointment,expiresAt}}
  const host=await setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan},undefined,'owner')
  const user=await host.session('owner',false)
  const home=async (who,path,company)=>{
   const r=await who.visit(path)
   assert.equal(r.status,200)
   const html=await r.text()
   assert.equal(html.includes('dashboard enterprise-shell'),company,state+' '+path)
   if(company)assert.doesNotMatch(html,/dashboard-sidebar|class="job-home"|\/dashboard\/editor#education/)
  }
  await home(user,'/dashboard',true)
  await home(user,'/dashboard?lang=en',true)
  await home(user,'/dashboard?personal=1&lang=en',false)
  await home(user,'/dashboard/enterprise?lang=zh',true)
  await home(user,'/dashboard',true)
  const other=await host.session('other',false)
  await home(other,'/dashboard',false)
  assert.equal((await (await host.session('judge',false)).visit('/dashboard/enterprise')).status,403)
  assert.equal((await user.visit('/dashboard/management')).status,403)
  if(state!=='active') {
    const response=await user.visit('/api/recruitment',{op:'modules'})
    if(response.ok)assert.ok(!(await response.json()).testRoom?.jobs?.length)
    else assert.ok([403,404].includes(response.status))
  }
  await host.mf.dispose()
 }
})
