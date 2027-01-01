// Signed-off synthetic trial state, local UI, provider-shaped fixtures only.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {build} from 'esbuild'
import {createTrialStore} from '../../lib/recruitment-review/trial-engine.mjs'
import {trialGateway} from '../../lib/recruitment-review/trial-gateway.mjs'
import {trialOrg as org,jobs,sample} from '../../lib/recruitment-review/trial.mjs'
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
test('actual interview panel keeps private edits on explicit 1280 cutoff and never dispatches again',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 const store=createTrialStore({
  sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},
  transactionSync(f){db.exec('BEGIN');try{const v=f();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}},
  async sync(){assert.equal(db.isTransaction,false)}
 })
 const rate={model:'gpt-6.2-sol',priceId:'fixture',inputRate:1,outputRate:2,maxInput:50000,maxOutput:1280}
 const plan={org,owner:randomUUID(),reviewer:randomUUID(),mode:'provider',rate,cap:120000,hold:60000,
  until:Date.now()+600000,requests:2,funding:{ticket:randomUUID(),verifiedPrices:true,exclusive:true,
    openingCalls:32,openingHeld:3544528000,approvedTotal:3545248000}}
 let calls=0
 const ask=body=>{
  calls++
  const {input,max_output_tokens}=JSON.parse(body)
  assert.equal(max_output_tokens,1280)
  const {source,contract,task,revision}=JSON.parse(input)
  assert.equal(task,'INTERVIEW_QUESTIONS')
  const envelope={id:randomUUID(),model:rate.model,service_tier:'default',usage:{input_tokens:410,output_tokens:1280}}
  if(calls===2)return Response.json({...envelope,status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[]})
  assert.equal(calls,1)
  const question={contract,task,revision,nodes:[],roots:source.map((_,i)=>i),
   facts:source.map(s=>({source:s.id,span:s.text,kind:'BACKGROUND',field:'OTHER'})),
   draft:[{sources:[source[0].id,source.find(s=>s.scope==='profile').id],text:'你会如何复核项目记录？'}],review:[],conflicts:[]}
  return Response.json({...envelope,status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(question)}]}]})
 }
 const act=(actor,cmd)=>store(plan,actor,{org,...cmd},[9,10,11],ask)
 const control=(actor,action,s)=>act(actor,{op:'trialReview',action,expected:s?.version,stamp:s?.stamp,confirmed:true})
 const first=await control(plan.owner,'status'),pending=await control(plan.owner,'submit',first.body)
 assert.equal((await control(plan.reviewer,'grant',pending.body)).body.state,'test_only')
 const env={ECV_TRIAL_PROVIDER:plan.funding.ticket,ECV_TRIAL_ENTERPRISE_KEY:'offline-only',
  ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(plan),ECV_REVIEW_MODE:'private-v1',
  ECV_REVIEW_STATE:{getByName(){return {run:(actor,_stamp,cmd)=>act(actor,cmd)}}}}
 const props={org,scope:'offline',job:jobs[0],card:{id:sample.id,revision:1,contact:true}}
 const src=`import {MaterialPanel} from './app/dashboard/recruitment/material-panel';
 import {UiLocaleProvider} from './app/_components/ui-locale';import {createRoot} from 'react-dom/client';
 createRoot(document.querySelector('main')).render(<UiLocaleProvider><MaterialPanel {...${JSON.stringify(props)}}/></UiLocaleProvider>)`
 const b=await build({stdin:{resolveDir:resolve('.'),loader:'tsx',contents:src},bundle:true,platform:'browser',jsx:'automatic',
  write:false,alias:{'vinext/shims/navigation':resolve('examples/review/navigation.mjs')},define:{'process.env.NODE_ENV':'"production"'}})
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--no-proxy-server']})
 t.after(()=>browser.close())
 const page=await browser.newPage({locale:'zh-CN',viewport:{width:390,height:844}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.name))
 page.setDefaultTimeout(5000)
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  assert.equal(u.origin,'https://interview.invalid')
  if(u.pathname==='/api/recruitment'){
   const reply=await trialGateway(env,plan.owner,req.postDataJSON(),async query=>{
    if(query.op==='modules')return {stages:[9,10,11],duty:null}
    assert.equal(query.op,'organizations');return []
   })
   return route.fulfill({status:reply.status,json:reply.body})
  }
  return route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><main></main><script>'+b.outputFiles[0].text+'</script>'})
 })
 await page.goto('https://interview.invalid/?lang=zh')
 const click=name=>page.getByRole('button',{name,exact:true}).click()
 await click('资料助手')
 await page.getByLabel('辅助任务').selectOption('INTERVIEW_QUESTIONS')
 await click('生成建议')
 const box=page.getByLabel('私人草稿',{exact:true})
 assert.equal(await box.inputValue(),'你会如何复核项目记录？')
 await click('保存私人草稿')
 await page.getByText('服务端已保存私稿。',{exact:true}).waitFor()
 await box.fill('你会如何复核项目记录？请举例。')
 page.once('dialog',d=>d.accept())
 await click('重新生成建议')
 await page.getByText(/输出达到上限/).waitFor()
 assert.equal(await box.inputValue(),'你会如何复核项目记录？请举例。')
 assert.equal(await page.getByRole('button',{name:'确认采用到私稿'}).count(),0)
 await page.waitForLoadState('networkidle')
 assert.deepEqual(errors,[])
 assert.doesNotMatch(await page.locator('body').innerText(),/个人试验次数 1/)
 assert.match(await page.locator('body').innerText(),/最新用量待核对/)
 assert.equal(calls,2)
 assert.equal(db.prepare('SELECT count(*) n FROM drafts').get().n,1)
 if(process.env.INTERVIEW_SHOT)await page.screenshot({path:process.env.INTERVIEW_SHOT,fullPage:true})
 page.once('dialog',d=>d.accept())
 await click('重新读取')
 await page.getByText(/个人试验次数 2/).waitFor()
 assert.equal(calls,2)
 assert.equal(await box.inputValue(),'你会如何复核项目记录？')
})
