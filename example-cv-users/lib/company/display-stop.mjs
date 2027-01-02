// Official virtual traffic has a single owner outside the Users restore set.
// The app has a stop-only binding, never the recovery/enrollment interface.
import {trialOrg} from '../recruitment-review/trial.mjs'
import {virtualPath} from './virtual.mjs'
export const controlledHost=origin=>origin==='https://sites.example-cv.com'||origin==='https://example-cv.com'
export const edgeOnly=url=>controlledHost(url.origin)&&(url.pathname===virtualPath||url.pathname.startsWith(virtualPath+'/'))
export const protectedExhibit=env=>controlledHost(env.ECV_COMPANY_ORIGIN)||env.ECV_EXHIBIT_STOP!==undefined
export async function recordStop(env,owner){
 try{
  const reply=await env.ECV_EXHIBIT_STOP.stop(trialOrg,owner)
  return reply?.state==='stopped'&&reply.version===9&&Number.isSafeInteger(reply.seq)&&reply.seq>0
 }catch(error){
  console.warn('Exhibit stop was not confirmed',error.name)
  return false
 }
}
