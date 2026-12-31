// Local, explicit invocations only. Never create resources or attach routes.
import {spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {bridgePlan} from './plan.mjs'
const [file,action='plan',confirmation]=process.argv.slice(2)
const options=JSON.parse(readFileSync(file,'utf8'))
const config=bridgePlan(options)
const dir=mkdtempSync(join(tmpdir(),'ecv-worker-'))
const json=join(dir,'wrangler.json')
writeFileSync(json,JSON.stringify(config),{mode:0o600})
const execute=(cmd,args)=>{
 const r=spawnSync(cmd,args,{encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false',CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'}})
 if(r.error||r.status!==0)throw Error('COMMAND_FAILED '+cmd+' '+String(r.status))
 return r.stdout.trim()
}
const head=execute('git',['rev-parse','HEAD'])
const call=args=>execute(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),...args,'--config',json])
if(!['plan','deploy','rollback'].includes(action))throw Error('ACTION')
const hash=createHash('sha256').update(readFileSync(config.main)).digest('hex')
const context={name:config.name,role:config.vars.ROLE,head,hash,action}
if(action==='plan'){
 call(['deploy','--dry-run','--outdir',dir+'/bundle'])
 console.log(JSON.stringify({...context,uploaded:false,local:dir+'/bundle'}))
}else{
 if(confirmation!==config.name+'@'+head||options.approvedHead!==head||!options.approval||
    !/^[\da-f]{32}$/i.test(options.account)||process.env.CLOUDFLARE_ACCOUNT_ID!==options.account||
    !/^[\da-f-]{36}$/i.test(options.rollback)||options.expectedHash!==hash||
    execute('git',['status','--porcelain','--untracked-files=no'])||
    config.vars.PRIVATE_ORIGIN.endsWith('.invalid')||options.existingTargetConfirmed!==true)
   throw Error('APPROVED_EXISTING_TARGET_REQUIRED')
 const receipt=action==='deploy'?call(['deploy']):call(['rollback',options.rollback,'--yes'])
 const id=receipt.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/ig)?.at(-1)
 console.log(JSON.stringify({...context,cliExit:0,observedId:id??null,verifiedTraffic:null}))
}
