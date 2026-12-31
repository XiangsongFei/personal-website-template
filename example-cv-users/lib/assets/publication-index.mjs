// Trusted publication inputs only. Storage file is NOT the recovery watermark.
// Open one catalog per site. The generation and publication pointer must come from
// two fresh authority reads, never the archived copy itself.
import {DatabaseSync}from'node:sqlite'
const positive=n=>Number.isSafeInteger(n)&&n>0
function check(value){if(!value)throw Error('PUBLICATION_MISMATCH')}
export function publicationIndex(path,{site,origin,pointer,project}){
 const db=new DatabaseSync(path)
 db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS publication_index (site TEXT NOT NULL, gen INTEGER NOT NULL, rev INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(site,gen,rev))')
 const lookup=db.prepare('SELECT body FROM publication_index WHERE site=? AND gen=? AND rev=?')
 function prepare(epoch,snapshot,receipt){
  const v=project(snapshot)
  check(positive(epoch)&&v&&v.site===site&&v.origin===origin&&v.approved&&v.published&&v.imageSlots.length===v.projects.length+1)
  check(receipt?.generation===epoch&&receipt.site===site&&receipt.revision===v.revision&&receipt.committed===true)
  check(Array.isArray(receipt.order)&&receipt.order.length===v.projects.length&&v.projects.every((p,i)=>p.id===receipt.order[i]))
  const body=JSON.stringify(v)
  db.prepare('INSERT INTO publication_index VALUES(?,?,?,?) ON CONFLICT DO NOTHING').run(site,epoch,v.revision,body)
  check(lookup.get(site,epoch,v.revision)?.body===body)
 }
 const live=x=>x&&x.site===site&&x.origin===origin&&x.approved===true&&x.published===true&&positive(x.revision)&&positive(x.generation)
 async function publication(s){
  if(s!==site)return null
  const a=await pointer(site)
  if(!live(a))return null
  const {generation,revision}=a
  const body=lookup.get(site,generation,revision)?.body
  if(!body)return null
  const b=await pointer(site)
  if(!live(b)||b.revision!==revision||b.generation!==generation)return null
  const x=project(JSON.parse(body))
  return x?.revision===revision&&x.site===site&&x.origin===origin?x:null
 }
 return {prepare,publication,close:()=>db.close()}
}
