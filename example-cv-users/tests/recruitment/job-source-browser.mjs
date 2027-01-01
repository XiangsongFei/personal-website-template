import {resolve} from'node:path'
import assert from'node:assert/strict'
import test from'node:test'
import {randomUUID as id} from'node:crypto'
import {DatabaseSync} from'node:sqlite'
const imp=s=>import(resolve(s))
const {build}=await imp('node_modules/esbuild/lib/main.js')
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE)
const {createTrialStore}=await imp('lib/recruitment-review/trial-engine.mjs')
const {trialOrg:org,jobs}=await imp('lib/recruitment-review/trial.mjs')
test('fresh draft, scope separation, edit and explicit single field correction',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close())
 const engine=createTrialStore({sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},
  transactionSync(f){db.exec('BEGIN');try{const v=f();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}},
  async sync(){assert.equal(db.isTransaction,false)}})
 const plan={org,owner:id(),reviewer:id(),until:Date.now()+600000,mode:'simulated',requests:30,hold:10,cap:300}
 const act=(actor,cmd)=>engine(plan,actor,{org,...cmd},[9,10,11],()=>{throw Error('PROVIDER_FORBIDDEN')})
 const control=(actor,action,state)=>act(actor,{op:'trialReview',action,expected:state?.version,stamp:state?.stamp,confirmed:true})
 const first=await control(plan.owner,'status'),request=await control(plan.owner,'submit',first.body)
 assert.equal((await control(plan.reviewer,'grant',request.body)).body.state,'test_only')
 const entry=`import {MaterialPanel} from './app/dashboard/recruitment/material-panel';import{UiLocaleProvider}from'./app/_components/ui-locale';import{createRoot}from'react-dom/client';createRoot(document.querySelector('main')).render(<UiLocaleProvider pageTitle="dashboard"><MaterialPanel org="${org}" scope="scope" job={{id:"${jobs[0].id}",revision:1}}/></UiLocaleProvider>)`
 const b=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:entry},bundle:true,platform:'browser',jsx:'automatic',write:false,alias:{'vinext/shims/navigation':resolve('examples/review/navigation.mjs')},define:{'process.env.NODE_ENV':'"production"'}})
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--no-proxy-server']})
 t.after(()=>browser.close())
 const page=await browser.newPage({locale:'zh-CN',viewport:{width:390,height:844}})
 const errors=[];page.on('pageerror',e=>errors.push(e.name))
 page.setDefaultTimeout(4200)
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());assert.equal(u.origin,'https://qa.invalid')
  if(u.pathname==='/api/recruitment'){
   const input=req.postDataJSON()
   const out=await act(plan.owner,input)
   console.log(input.action,out.status)
   return route.fulfill({status:out.status,json:out.body})
  }
  return route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><main></main><script>'+b.outputFiles[0].text+'</script>'})
 })
 const btn=name=>page.getByRole('button',{name,exact:true})
 const click=name=>btn(name).click()
 const role=page.getByRole('textbox',{name:'私人草稿',exact:true})
 await page.goto('https://qa.invalid/?lang=zh')
 await click('岗位助手')
 const supplemental=page.getByRole('textbox',{name:'补充岗位原文（可选）'})
 await supplemental.fill('新岗位：品牌策划。')
 assert.ok(await btn('生成建议').isDisabled())
 page.once('dialog',d=>d.accept())
 await click('新建独立岗位私稿')
 const fresh=page.getByRole('textbox',{name:'新岗位完整原文'})
 assert.equal(await fresh.inputValue(),'')
 const content='品牌策划。熟悉活动流程。'
 await fresh.fill(content)
 await click('生成建议')
 assert.equal((await role.inputValue()).replaceAll('\n',''),content)
 await click('保存私人草稿')
 await page.getByText('服务端已保存私稿。').waitFor()
 await page.reload()
 await click('岗位助手')
 await click('继续本标签最近的新岗位私稿')
 assert.equal((await role.inputValue()).replaceAll('\n',''),content)
 await click('沿用已选岗位')
 await supplemental.waitFor()
 assert.equal(await role.count(),0)
 await page.getByLabel('如何处理已选岗位').selectOption('skills')
 await page.getByLabel('替换字段的完整内容').fill('Figma 必需。')
 await click('生成建议')
 const next=await role.inputValue()
 assert.match(next,/数据记录员/)
 assert.match(next,/Figma/)
 assert.doesNotMatch(next,/SQL|品牌策划/)
 assert.deepEqual(errors,[])
})
