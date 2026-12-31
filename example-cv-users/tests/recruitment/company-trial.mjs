import {test}from'node:test'
import {randomUUID as id}from'node:crypto'
import assert from'node:assert/strict'
import {fixture,facts}from'./fixture.mjs'
import {company}from'../../scripts/trial/company.mjs'
test('dedicated synthetic owner, independent reviewer, saved jobs and manual reply only',async t=>{
 const f=await fixture(t);await f.open()
 const reviewer=await f.account('review')
 await f.sql("INSERT INTO cv_recruit.staff VALUES('"+reviewer.id+"','review',now()+interval '1 hour')")
 const cfg={site:(await f.account('owner')).site,syntheticOnly:true,approved:true,creationRequest:id(),submitRequest:id(),jobs:[id(),id()]}
 const owner=cmd=>f.post('owner',cmd)
 const apply=action=>company(owner,cfg,action,cfg.site+'@'+action)
 assert.equal((await company(owner,cfg)).organizations,0)
 await assert.rejects(company(owner,cfg,'create'))
 cfg.org=(await apply('create')).org
 await assert.rejects(apply('create'))
 await assert.rejects(apply('jobs'))
 await apply('submit')
 await f.change('review','approve',{org:cfg.org,revision:2,human:true})
 assert.equal((await apply('jobs')).jobs,2)
 assert.equal((await apply('jobs')).jobs,2)
 await f.change('member','apply',{org:cfg.org})
 await f.change('student','saveDraft',{revision:0,spec:facts})
 await f.change('student','publishCard',{revision:1,agree:true,search:true,contact:true,consentVersion:1,preview:facts,show:Object.keys(facts)})
 const candidate=(await owner({op:'browse',org:cfg.org,page:0})).items[0]
 await f.change('owner','propose',{org:cfg.org,id:candidate.id,revision:candidate.revision,human:true})
 const row=(await f.post('student',{op:'inbox',page:0})).rows[0]
 await f.change('student','reply',{id:row.id,decision:'accepted'})
 assert.equal((await f.post('student',{op:'inbox',page:0})).rows[0].state,'accepted')
})
