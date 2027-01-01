import test from'node:test'
import assert from'node:assert/strict'
import {DatabaseSync}from'node:sqlite'
import {mkdtempSync,readFileSync}from'node:fs'
import {tmpdir}from'node:os'
import {join}from'node:path'
import {comparePoint,inspect}from'../scripts/rehearsal/portfolio-coverage.mjs'
test('company assets, table additions and read-only byte stability',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'synthetic-company-')),'local.sqlite')
 const change=q=>{const db=new DatabaseSync(file);try{db.exec(q)}finally{db.close()}}
 change('CREATE TABLE company_site(k INTEGER,body TEXT)')
 assert.throws(()=>inspect('company',file),/SCHEMA/)
 change(['company_media','company_versions','company_receipts','company_copy'].map(n=>'CREATE TABLE '+n+'(id TEXT)').join(';'))
 const before=inspect('company',file)
 change("INSERT INTO company_media VALUES('local-private-sample')")
 const bytes=readFileSync(file)
 const second=inspect('company',file)
 assert.deepEqual(bytes,readFileSync(file))
 assert.equal(JSON.stringify(second).includes('local-private-sample'),false)
 assert.notEqual(before.digest,second.digest)
 change('CREATE TABLE fresh(k INTEGER)')
 assert.notEqual(second.digest,inspect('company',file).digest)
})
test('inventory equality alone cannot restore grants, membership or balances',()=>{
 const point='1'.repeat(64),digest='a'.repeat(64)
 const required=['pg','private','gallery','directory','company','recruitment','derivative']
 const inventory=required.map(kind=>({id:point,kind,size:1,digest}))
 const source={sealed:true,pending:0,point,inventory}
 const copy={...source,readBack:true}
 const evidence={source,copy,required}
 assert.equal(comparePoint(evidence).state,'HOLD')
 const authority={external:true,point,evidence:digest,media:true,address:true,approval:true,budget:true,currentEpoch:true,contact:true}
 const ok={...evidence,authority}
 assert.equal(comparePoint(ok).state,'READY_FOR_MANUAL_REVIEW')
 assert.equal(comparePoint(ok).mayActivate,false)
 for(const k of ['media','address','contact','budget','approval','currentEpoch']){
  assert.equal(comparePoint({...ok,authority:{...authority,[k]:false}}).state,'HOLD')
 }
 for(const patch of [{inventory:inventory.slice(1)},{pending:1},{readBack:false},{inventory:inventory.map(x=>({...x,size:2}))}]){
  assert.equal(comparePoint({...ok,copy:{...copy,...patch}}).state,'HOLD')
 }
 assert.throws(()=>comparePoint({...ok,source:{...source,inventory:[...inventory,inventory[0]]}}),/DUPLICATE/)
})
