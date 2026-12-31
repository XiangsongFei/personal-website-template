import {collection,intro,art,digest} from './collection.mjs'
import {randomUUID as id} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {prepareIntroduction,introductionPath}from'../../lib/editor/introduction-dto.ts'
import {resumeTextPath}from'../../lib/editor/resume-text.ts'
import {savedPreviewPath}from'../../lib/editor/saved-preview.ts'

function check(ok,at){if(!ok)throw Error('STOP_'+at)}
export async function assets(){
 const files=[]
 for(const [i,p]of [null,...collection().projects.entries].entries()){
  const bytes=await art(i-1)
  files.push({slot:p?'project:'+p.id:'avatar',kind:p?'image':'avatar',bytes,digest:digest(bytes),name:'lan-study-'+i+'.png'})
 }
 return files
}
// The caller provides a normal logged-in user transport, not an admin key.
// Never reserve a URL, select an existing profile, or publish on behalf of a user.
export async function seed(request,{site,mode='check',confirm,slots=[]}){
 check(site&&['check','save','upload','link','grant','revoke'].includes(mode),'MODE')
 if(mode!=='check')check(confirm===site+'@'+mode,'CONFIRM')
 const preview=async()=> (await request(savedPreviewPath)).snapshot
 const list=async()=> request('/api/files')
 const before=await preview()
 check(before.siteId===site,'SITE')
 const catalog=await list()
 check(catalog.siteId===site,'CATALOG')
 const content=collection()
 if(mode==='check')return {files:catalog.files.length,png:catalog.capabilities.photoProfile,
  consent:catalog.capabilities.imageConsent===true,empty:before.sections.every(x=>!x.revision)&&!before.introduction.revision}
 const verified=state=>{
  check(state.siteId===site,'TARGET')
  for(const row of state.sections){
   if(row.revision)check(Object.hasOwn(content,row.section)&&equal(content[row.section],row.content),'DIFFERENT_'+row.section)
  }
  if(state.introduction.revision)check(equal(state.introduction.record?.translations,intro),'DIFFERENT_INTRO')
 }
 verified(before)
 if(mode==='save'){
  check(!catalog.files.length&&!Object.keys(catalog.references).length,'NONEMPTY_FILES')
  for(const [section,data]of Object.entries(content)){
   if(before.sections.find(s=>s.section===section)?.revision)continue
   const r=await request(resumeTextPath+'/save',{siteId:site,section,expectedRevision:0,requestId:id(),content:data})
   check(r.state==='saved'&&r.snapshot.siteId===site,'SAVE_'+section)
  }
  if(!before.introduction.revision){
   const cmd=prepareIntroduction(before.introduction,intro,id())
   check((await request(introductionPath,cmd.body)).state==='saved','INTRO')
  }
  verified(await preview())
  return {private:true,sections:Object.keys(content).length+1}
 }
 const prepared=await assets()
 check(before.introduction.revision&&Object.keys(content).every(k=>before.sections.some(s=>s.section===k&&s.revision)),'SAVE_FIRST')
 check(prepared.slice(1).every(p=>catalog.projectIds.includes(p.slot.slice(8))),'PROJECT_IDS')
 const match=(row,p)=>row.sha256===p.digest&&row.name===p.name&&row.kind===p.kind&&row.state==='ready'
 check(catalog.files.every(row=>prepared.some(p=>match(row,p))),'UNEXPECTED_FILE')
 check(new Set(catalog.files.map(r=>r.name)).size===catalog.files.length,'DUPLICATE')
 if(mode==='grant'||mode==='revoke')check(slots.length&&new Set(slots).size===slots.length&&slots.every(s=>prepared.some(p=>p.slot===s)),'EXPLICIT_SLOTS')
 const out=[]
 for(const p of prepared){
  if((mode==='grant'||mode==='revoke')&&!slots.includes(p.slot))continue
  const cat=await list()
  check(cat.siteId===site,'SESSION_CHANGED')
  let file=cat.files.find(f=>match(f,p))
  if(mode==='upload'&&!file){
   check(cat.capabilities.photoProfile==='png-v2'&&!cat.capabilities.legacyWriteOnly,'TRIAL_ONLY')
   const result=await request('/api/files/upload',p.bytes,{'Content-Type':'image/png','X-Asset-Kind':p.kind,
    'X-Asset-Name':p.name,'X-Request-Id':id()})
   const after=await list()
   check(equal(after.references,cat.references),'ATTACHMENT_CHANGED')
   file=after.files.find(f=>match(f,p)&&f.id===result.assetId)
  }
  check(file,'MISSING_UPLOAD')
  if(mode==='link'&&cat.references[p.slot]!==file.id){
   check(!cat.references[p.slot]&&cat.capabilities.reference,'SLOT_OCCUPIED')
   await request('/api/files/reference',{requestId:id(),expectedRevision:cat.revision,slot:p.slot,assetId:file.id})
   check((await list()).references[p.slot]===file.id,'LINK_READBACK')
  }
  if(mode==='grant'||mode==='revoke'){
   check(cat.capabilities.imageConsent&&cat.references[p.slot]===file.id,'GRANT_SCOPE')
   const grant=mode==='grant'
   await request('/api/image-consent',{slot:p.slot,asset:file.id,grant})
   const r=await request('/api/image-consent?slot='+encodeURIComponent(p.slot))
   check(grant?r.granted===file.id:!r.granted&&!r.visible,'CONSENT_READBACK')
  }
  out.push({name:p.name,size:p.bytes.length,slot:p.slot})
 }
 return {mode,items:out,publishedByTool:false}
}
