// At recovery, keep the visitor route offline and discard prior public
// capability state. This produces a NEW empty local store, never overwrites
// a recovered archive. Re-open only after proof of the current publication
// pointer, read-back on all instances and completion of cache invalidation.
import {openSync,closeSync} from 'node:fs'
export function isolatedPolicy(file,createPolicy,site,currentVersion){
 if(!Number.isSafeInteger(currentVersion)||currentVersion<1)throw Error('POINTER_REQUIRED')
 const fd=openSync(file,'wx',0o600);closeSync(fd)
 const p=createPolicy(file)
 try{
  // An empty instance has no live or pending grants. A legitimate future
  // prepare/commit will use the trusted version, not an imported old handle.
  if(Object.keys(p.projected(site,currentVersion)).length)throw Error('NONEMPTY')
  return p
 }catch(e){p.close();throw e}
}
