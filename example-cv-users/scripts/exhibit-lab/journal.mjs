// An attempted endpoint never becomes eligible on timeout, process restart or version change.
import {createHash,randomUUID} from 'node:crypto'
import {closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
export const target='ecv-private-binding-lab'
export const methods=Object.freeze({Commissioning:'inspect',Recovery:'run',Withdrawal:'stop',MediaWindow:'run',MediaOwner:'run'})
export const digest=x=>createHash('sha256').update(x).digest('hex')
export const versionOK=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
export function need(v,code){if(!v)throw Error(code)}
export function eligible(role){
 need(Object.hasOwn(methods,role),'UNKNOWN_ENTRY')
 need(role!=='Commissioning','PREVIOUS_ATTEMPT_UNKNOWN')
}
function syncDir(path){
 const fd=openSync(path,'r')
 try{fsyncSync(fd)}finally{closeSync(fd)}
}
function entry(dir,key,data){
 const fd=openSync(join(dir,key+'.json'),'wx',0o600)
 try{writeFileSync(fd,JSON.stringify(data)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
 syncDir(dir)
}
const read=(dir,key)=>JSON.parse(readFileSync(join(dir,key+'.json'),'utf8'))
const stamp=()=>new Date().toISOString()
export function reserve(root,role,id){
 eligible(role)
 need(versionOK(id),'BAD_VERSION')
 mkdirSync(root,{recursive:true,mode:0o700})
 const meta=lstatSync(root)
 need(meta.isDirectory()&&meta.uid===process.getuid()&&!(meta.mode&0o077),'UNSAFE_JOURNAL')
 const dir=join(root,role)
 // An interrupted mkdir or incomplete receipt blocks future attempts too.
 mkdirSync(dir,{mode:0o700})
 syncDir(root)
 const challenge=randomUUID()
 const attempt={protocol:'exhibit-probe-v1',target,role,attempt:randomUUID(),at:stamp(),versionDigest:digest(id),challengeDigest:digest(challenge)}
 entry(dir,'reserved',attempt)
 let sent=false
 return {challenge,attempt,
  intent(){
   entry(dir,'intent',{...attempt,intentAt:stamp()})
   sent=true
  },
  finish(response,reason){
   const ok=sent&&response?.challenge===challenge&&response?.version===id&&
    response?.role===role&&response?.protocol===attempt.protocol
   const record={...attempt,completed:stamp(),result:ok?'VERIFIED':sent?'UNKNOWN':'NOT_SENT',
    reason:ok?'MATCHED':reason,mayHaveReached:sent}
   if(ok)record.observed={role:response.role,protocol:response.protocol,versionDigest:digest(response.version),challengeDigest:digest(response.challenge)}
   entry(dir,'receipt',record)
   return record
  }}
}
export function inspect(root,role){
 if(role==='Commissioning')return {target,role,result:'UNKNOWN',reason:'PRIOR_RUN',retry:false}
 eligible(role)
 const dir=join(root,role)
 if(!existsSync(dir))return {target,role,result:'NO_LOCAL_RECORD',retry:false}
 const unknown={target,role,result:'UNKNOWN',retry:false}
 try{
  const begin=read(dir,'reserved'),result=read(dir,'receipt')
  const keys=['target','role','protocol','attempt','at','versionDigest','challengeDigest']
  need(begin.target===target&&begin.role===role&&begin.protocol==='exhibit-probe-v1'&&versionOK(begin.attempt)&&
    [begin.versionDigest,begin.challengeDigest].every(s=>/^[\da-f]{64}$/.test(s)),'BAD_RECORD')
  const same=item=>keys.every(k=>item[k]===begin[k])
  need(same(result),'MIXED_RECEIPTS')
  if(result.result==='NOT_SENT'&&!existsSync(join(dir,'intent.json'))&&result.mayHaveReached===false)
   return {...unknown,result:'NOT_SENT',attempt:begin.attempt}
  need(same(read(dir,'intent'))&&result.mayHaveReached===true,'MISSING_INTENT')
  if(result.result!=='VERIFIED')return {...unknown,attempt:begin.attempt}
  need(['role','protocol','versionDigest','challengeDigest'].every(k=>result.observed?.[k]===begin[k]),'BAD_RECEIPT')
  return {target,role,result:'VERIFIED',versionDigest:begin.versionDigest,completed:result.completed,attempt:begin.attempt,retry:false}
 }catch(error){return {...unknown,reason:error.code==='ENOENT'?'INCOMPLETE':'INCONSISTENT'}}
}
