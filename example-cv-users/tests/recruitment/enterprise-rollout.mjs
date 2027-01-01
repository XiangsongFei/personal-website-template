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

test('the signed synthetic reviewer projection does not grant navigation or staff access to another identity',{timeout:110000},async t=>{
 const f=await fixture(t)
 await f.open()
 const owner=await f.account('owner'),judge=await f.account('judge')
 await f.account('unlisted')
 const plan={org:trialOrg,owner:owner.id,mode:'simulated',until:Date.now()+3600000,cap:120,requests:12,hold:10,
   simulatedReviewer:{id:judge.id,appointment:randomUUID(),expiresAt:Date.now()+600000}}
 const dir=mkdtempSync(join(tmpdir(),'ecv-navigation-'))
 const boot=tag=>setup(t,undefined,undefined,undefined,false,undefined,undefined,{fixture:f,dir,plan},undefined,tag)
 await f.sql("SET ecv.sim_reviewer='simulation-review-v1-up';\n"+reviewerSQL('original','up'))
 const old=await boot(undefined)
 assert.equal((await old.session('owner',false)).preview,undefined)
 await old.mf.dispose()
 const active=await boot('owner')
 const selected=await active.session('owner',false)
 assert.equal(selected.preview,true)
 for(const tag of ['judge','unlisted'])assert.equal((await active.session(tag,false)).preview,undefined)
 const other=await active.session('unlisted',false)
 const body=await (await other.visit('/dashboard/enterprise')).text()
 assert.doesNotMatch(body,/data-enterprise-logout/)
 const primary=await selected.visit('/dashboard/enterprise')
 assert.equal(primary.status,200)
 assert.match(await primary.text(),/data-enterprise-logout/)
 assert.equal((await selected.visit('/dashboard/management')).status,403)
 await active.mf.dispose()
 const mismatched=await boot('unlisted')
 assert.equal((await mismatched.session('unlisted',false)).preview,undefined)
})
