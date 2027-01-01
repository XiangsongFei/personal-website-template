// Local manifests only. No remote credentials, connection, restore or activation.
// Compare a *pinned* point and its copy. Do not compare two moving directories.
import {DatabaseSync}from'node:sqlite'
import {createHash}from'node:crypto'
import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'

const sha=data=>createHash('sha256').update(data).digest('hex')
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const need=(x,m)=>{if(!x)throw Error(m)}
const keys={
 company:['company_site','company_media','company_versions','company_receipts','company_copy'],
 directory:['website_address','website_address_log'],
 recruitment:['calls','drafts','decisions','simulation_decisions','prior','budgets'],
 personalGuide:['personal_guidance'],
 gallery:['consent']
}
export const pgCatalog=`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='10s';
SELECT n.nspname,c.relname,string_agg(a.attname||':'||pg_catalog.format_type(a.atttypid,a.atttypmod),',' ORDER BY a.attnum)
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 WHERE c.relkind IN ('r','p') AND n.nspname IN ('cv_product_private','cv_v41_files','cv_recruit','cv_contact_candidate')
 GROUP BY n.nspname,c.relname ORDER BY 1,2;
ROLLBACK;`
export function inspect(kind,source){
 need(Object.hasOwn(keys,kind),'KIND')
 const db=new DatabaseSync(source,{readOnly:true})
 try{
  db.exec('BEGIN')
  const names=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name)
  need(keys[kind].every(name=>names.includes(name)),'INCOMPLETE_SCHEMA')
  const tables=names.map(name=>{
   need(/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name),'UNSUPPORTED_TABLE')
   const q=db.prepare('SELECT * FROM "'+name+'"')
   q.setReadBigInts(true)
   const hashes=[]
   for(const row of q.iterate()){
    hashes.push(sha(JSON.stringify(row,(_,v)=>typeof v==='bigint'?{integer:String(v)}:v)))
   }
   const schema=db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name=? ORDER BY type,name").all(name)
   return [name,hashes.length,sha(JSON.stringify([schema,hashes.sort()]))]
  })
  db.exec('ROLLBACK')
  return {kind,rows:tables.reduce((n,x)=>n+x[1],0),tables:tables.length,digest:sha(JSON.stringify(tables))}
 }finally{db.close()}
}
function index(rows){
 need(Array.isArray(rows),'MISSING_MANIFEST')
 const m=new Map()
 for(const item of rows){
  need(hash(item.id)&&hash(item.digest)&&Number.isSafeInteger(item.size)&&item.size>=0&&
    ['pg','private','derivative',...Object.keys(keys)].includes(item.kind),'INVALID_ROW')
  const k=item.kind+'/'+item.id
  need(!m.has(k),'DUPLICATE');m.set(k,item)
 }
 return m
}
export function comparePoint({source,copy,required,authority}){
 need(hash(source.point)&&copy.point===source.point,'POINT_MISMATCH')
 need(Array.isArray(required)&&required.length>0&&required.includes('pg'),'EMPTY_SCOPE')
 const original=index(source.inventory),restored=index(copy.inventory)
 let missing=0,different=0,extra=0
 for(const [k,v]of original){
  const r=restored.get(k)
  if(!r)missing++
  else if(v.digest!==r.digest||v.size!==r.size)different++
 }
 for(const k of restored.keys())if(!original.has(k))extra++
 const uncovered=required.filter(kind=>![...original.values()].some(x=>x.kind===kind)).length
 const aligned=source.sealed===true&&copy.readBack===true&&source.pending===0&&copy.pending===0&&
  !missing&&!extra&&!different&&!uncovered
 // Independent evidence cannot be recovered from either side of the comparison.
 const checked=!!authority&&authority.external===true&&authority.point===source.point&&hash(authority.evidence)&&
  ['media','address','contact','approval','budget','currentEpoch'].every(k=>authority[k]===true)
 return {source:original.size,copy:restored.size,missing,different,extra,uncovered,aligned,checked,
  state:aligned&&checked?'READY_FOR_MANUAL_REVIEW':'HOLD',mayActivate:false}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [action='plan',path,file]=process.argv.slice(2)
 if(action==='schema')console.log(pgCatalog)
 else if(action==='inspect')console.log(JSON.stringify(inspect(path,file)))
 else if(action==='compare'){
  const result=comparePoint(JSON.parse(readFileSync(path,'utf8')))
  console.log(JSON.stringify(result))
  if(result.state==='HOLD')process.exitCode=2
 }else if(action==='plan')console.log(JSON.stringify({classes:keys,remote:false,mayActivate:false}))
 else throw Error('MODE')
}
