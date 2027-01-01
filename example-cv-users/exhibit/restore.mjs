// Operator-only library. Call through a private service binding from the
// existing approved operator environment. No HTTP routes or credentials.
import {need} from './ledger.mjs'

export async function preview(control){
 const status=await control.run({action:'status'})
 need(['held','live','stopped'].includes(status?.state)&&status.version===9&&
  Number.isSafeInteger(status.seq)&&status.seq>0&&/^[a-f0-9]{64}$/.test(status.tip),'NO_HEAD')
 return status
}
export async function hold(control,observed){
 const {state,tip}=await preview(control)
 need(state!=='stopped'&&observed?.tip===tip,'RECHECK')
 const locked=await control.run({action:'hold',expected:tip,confirmed:true})
 need(locked.state==='held'&&(await preview(control)).tip===locked.tip,'NO_HOLD')
 return locked
}
// Any failure before, during or after the callback leaves public reading
// disabled. A saved approval can never be reused as the recovery receipt.
export async function restoreOrRollback(control,observed,replaceAndCheck){
 const locked=await hold(control,observed)
 const evidence=await replaceAndCheck(locked)
 const status=await preview(control)
 need(status.state==='held'&&status.tip===locked.tip,'CHANGED_DURING_RESTORE')
 need(evidence?.checked===true&&evidence.tip===locked.tip&&evidence.scope===locked.scope,'NO_POSTCHECK')
 return locked
}
export async function resume(control,locked,accepted){
 need(locked?.state==='held'&&accepted?.confirmed===true&&accepted.tip===locked.tip&&accepted.scope===locked.scope,'APPROVAL_REQUIRED')
 return control.run({action:'resume',confirmed:true,expected:locked.tip,scope:accepted.scope,text:accepted.text})
}
export async function stop(control,observed){
 const result=await control.run({action:'stop',expected:observed.tip,confirmed:true})
 need(result.state==='stopped'&&(await preview(control)).tip===result.tip,'STOP_UNCONFIRMED')
 return result
}
