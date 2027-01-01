// Optional evidence for newly installed components. No network or restore
// capability. Read pinned copies only, never copy an authority back into use.
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {inspect,comparePoint} from './portfolio-coverage.mjs';

const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const stamp=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const need=(value,code)=>{if(!value)throw Error(code);};
export const profiles={
 fifth:{kind:'pg',tables:['cv_v41_files.runtime','cv_v41_files.assets','cv_v41_files.slot_versions']},
 personalPool:{kind:'pg',tables:['cv_product_private.s5_release_scope','cv_product_private.s5_release_log','cv_product_private.s5_domains','cv_product_private.s5_addresses','cv_product_private.s5_events']},
 companyTranslation:{kind:'company',tables:['company_translations']},
 personalGuide:{kind:'personalGuide',tables:['personal_guidance']},
 companyPool:{kind:'directory',tables:['website_address','website_address_log']},
 companyMedia:{kind:'company',tables:['company_site','company_versions','company_media','company_copy','company_receipts'],generated:['thumb','detail']},
 provider:{kind:'recruitment',tables:['provider_decisions','provider_allocation','provider_attempts','calls','budgets','prior','drafts']},
};

// The PG fragments exist only when selected. Keep this in the same pinned
// snapshot as the ordinary inventory. No identifiers or payloads leave PG.
const sql={
 fifth:`SELECT jsonb_build_object(
   'contract', (SELECT count(*)=3 FROM pg_catalog.pg_proc p
      WHERE p.pronamespace='cv_v41_files'::regnamespace AND p.proname IN ('owner_slots','owner_files','r2_receipt')
        AND p.prosecdef AND strpos(p.prosrc,'fifth_photo_uid')>0)
     AND EXISTS(SELECT FROM pg_catalog.pg_constraint WHERE conname='fifth_photo_pair'
        AND conrelid='cv_v41_files.runtime'::regclass AND convalidated),
   'pending',(SELECT count(*) FROM cv_v41_files.assets WHERE ready_at IS NULL),
   'frontier',encode(sha256(convert_to(jsonb_build_array(photo_owners,extra_photo_uid,extra_photo_site,extra_photo_until,
      fifth_photo_uid,fifth_photo_site,fifth_photo_until,enabled,history_enabled)::text,'UTF8')),'hex'),
   'slots',(SELECT count(*) FROM cv_v41_files.slot_versions),
   'files',(SELECT count(*) FROM cv_v41_files.assets))
  FROM cv_v41_files.runtime WHERE singleton`,
 personalPool:`SELECT jsonb_build_object(
   'contract', to_regprocedure('cv_product_private.s5_reclaim_address(uuid,uuid,text,uuid,uuid,uuid,jsonb)') IS NOT NULL
     AND to_regprocedure('cv_product_private.s5_address_lifecycle(uuid,text,jsonb)') IS NOT NULL,
   'pending',0,
   'events',(SELECT count(*) FROM cv_product_private.s5_events),
   'domains',(SELECT count(*) FROM cv_product_private.s5_domains),
   'pointers',(SELECT count(*) FROM cv_product_private.s5_addresses),
   'frontier',encode(sha256(convert_to(jsonb_build_array(
     (SELECT jsonb_agg(to_jsonb(s) ORDER BY site_id) FROM cv_product_private.s5_release_scope s),
     (SELECT jsonb_agg(to_jsonb(l) ORDER BY seq) FROM cv_product_private.s5_release_log l),
     (SELECT jsonb_agg(to_jsonb(d) ORDER BY site_id) FROM cv_product_private.s5_domains d),
     (SELECT jsonb_agg(to_jsonb(a) ORDER BY site_id) FROM cv_product_private.s5_addresses a)
   )::text,'UTF8')),'hex'))`,
};
export function pgReport(feature){
 need(Object.hasOwn(sql,feature),'INVALID_PG_FEATURE');
 return "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path=pg_catalog;\nSET LOCAL timezone='UTC';\nSET LOCAL statement_timeout='10s';\n"+
   sql[feature]+";\nROLLBACK;";
}
const ledger='provider-independent-v1';
export function sqliteReport(feature,file){
 const profile=profiles[feature];
 need(profile&&Object.hasOwn(profiles,feature)&&profile.kind!=='pg','INVALID_SQLITE_FEATURE');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('BEGIN');
  for(const name of profile.tables)
   need(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name),'INCOMPLETE_FEATURE');
  const one=(q,...args)=>db.prepare(q).get(...args);
  let pending=0;
  const translation=profile.kind==='company'&&!!one("SELECT 1 AS n FROM sqlite_schema WHERE type='table' AND name='company_translations'");
  if(translation){
    pending=one(`SELECT count(*) AS n FROM company_translations WHERE
      mode IS NULL OR mode NOT IN ('provider','synthetic') OR status IS NOT 'ready' OR answer IS NULL
      OR typeof(input_tokens)<>'integer' OR input_tokens<1
      OR typeof(output_tokens)<>'integer' OR output_tokens<1`).n;
  }
  if(feature==='personalGuide'){
    pending=one(`SELECT count(*) AS n FROM personal_guidance WHERE
      state IS NULL OR state NOT IN ('complete','invalid') OR typeof(hold)<>'integer' OR hold<=0 OR
      CASE WHEN json_valid(observed) THEN
        json_type(observed,'$.estimate') IS NOT 'integer' OR json_extract(observed,'$.estimate') NOT BETWEEN 0 AND hold OR
        json_type(observed,'$.input') IS NOT 'integer' OR json_extract(observed,'$.input')<1 OR
        json_type(observed,'$.output') IS NOT 'integer' OR json_extract(observed,'$.output')<1
      ELSE 1 END`).n;
  }else if(feature==='provider'){
   const mismatch=one(`SELECT count(*) AS n FROM calls c
    LEFT JOIN provider_attempts t ON t.attempt=c.attempt
    LEFT JOIN provider_allocation a ON a.slot=1
    LEFT JOIN budgets b ON b.mode=c.mode
    WHERE c.mode=? AND (t.attempt IS NULL OR a.slot IS NULL OR t.batch<>a.batch
      OR c.hold IS NOT t.hold OR b.terms IS NOT a.terms OR t.model='' OR t.price_id=''
      OR t.input_rate<0 OR t.output_rate<0 OR t.stamp='')`,ledger);
   const orphan=one(`SELECT count(*) AS n FROM provider_attempts t
    LEFT JOIN calls c ON t.attempt=c.attempt AND c.mode=? WHERE c.attempt IS NULL`,ledger);
   const decisions=one('SELECT count(*) AS n FROM provider_decisions');
   const assigned=one('SELECT count(*) AS n FROM provider_allocation');
   const activeBudget=one('SELECT count(*) AS n FROM budgets WHERE mode=?',ledger);
   need(activeBudget.n<=assigned.n,'UNBOUND_BUDGET');
   need(mismatch.n===0&&orphan.n===0&&assigned.n===(decisions.n?1:0),'LEDGER_MISMATCH');
   pending=one(`SELECT count(*) AS n FROM calls WHERE mode=? AND
     (state IS NULL OR state NOT IN ('stale','invalid','ready')
     OR json_extract(observation,'$.estimate')>hold)`,ledger).n;
  }else if(feature==='companyMedia'){
   const record=one('SELECT body FROM company_site WHERE k=1');
   if(record){
    const s=JSON.parse(record.body);
    for(const g of Object.values(s.grants)){
     const asset=one('SELECT image,size FROM company_media WHERE id=?',g.asset);
     need(asset&&Buffer.from(asset.image,'base64').length===asset.size&&
       (g.hash===undefined||stamp(asset.image)===g.hash),'COMPANY_PIN_MISMATCH');
    }
   }
  }else if(feature==='companyPool'){
   const row=one('SELECT body FROM website_address WHERE k=1');
   if(row){
    const state=JSON.parse(row.body);
    const last=one('SELECT revision FROM website_address_log WHERE request=?',state.applied);
    need(last&&last.revision===state.record.revision&&
      (state.record.state==='published')===(state.record.publicationId!==null),'ADDRESS_EVENT_MISMATCH');
   }
  }
  const inventory=inspect(profile.kind,file);
  db.exec('ROLLBACK');
  return {contract:true,...(translation?{translation:true}:{}),frontier:inventory.digest,rows:inventory.rows,tables:inventory.tables,pending};
 }finally{db.close();}
}

// Each selected feature has a de-identified object id. External frontiers
// must be recorded outside the application snapshot and never restored.
export function compareRecovery(input){
 const base=comparePoint(input);
 const hold=reason=>({...base,state:'HOLD',reason,mayActivate:false});
 const entries=[...input.source.inventory,...input.copy.inventory];
 if(entries.some(item=>item.kind==='personalGuide'&&!item.features?.personalGuide))return hold('MISSING_GUIDANCE');
 if(input.features===undefined)return entries.some(x=>x.features!==undefined)||input.authority?.frontiers!==undefined?
   hold('MISSING_FEATURE_SCOPE'):base;
 if(!Array.isArray(input.features)||!input.features.length)return hold('EMPTY_FEATURE_SCOPE');
 if(input.authority?.readerStopped!==true||input.authority?.writerStopped!==true)return hold('STOP_REQUIRED');
 const seen=new Set();
 for(const row of input.features){
  if(!row||!Object.hasOwn(profiles,row.feature)||!hash(row.id))return hold('FEATURE_SCOPE');
  const {feature,id}=row;
  const key=feature+'/'+id;
  if(seen.has(key))return hold('DUPLICATE_FEATURE');
  seen.add(key);
  let first;
  for(const set of [input.source,input.copy]){
   const item=set.inventory.find(x=>x.kind===profiles[feature].kind&&x.id===id);
   const report=item?.features?.[feature];
   if(report?.contract!==true||!hash(report.frontier)||report.pending!==0)return hold('INCOMPLETE_FEATURE');
   if(first&&!isDeepStrictEqual(report,first))return hold('REPORT_MISMATCH');
   first=report;
   if(profiles[feature].kind!=='pg'&&report.frontier!==item.digest)return hold('COPY_CHANGED');
   const control=input.authority?.frontiers?.[key];
   if(!control||control.current!==report.frontier||control.reconciled!==true||
      control.independent!==true||!hash(control.receipt)||control.receipt===report.frontier)return hold('STALE_AUTHORITY');
   if(feature==='companyMedia'&&(control.thumbChecked!==true||control.detailChecked!==true||
       control.revokedDenied!==true))return hold('DERIVATIVE_CHECKS');
   if(feature==='companyMedia'&&report.translation===true&&
      !input.features.some(x=>x?.id===id&&x.feature==='companyTranslation'))return hold('TRANSLATION_CHECK');
   if(['provider','companyTranslation','personalGuide'].includes(feature)&&control.ledgerReconciled!==true)return hold('LEDGER_CHECK');
  }
 }
 for(const item of entries){
  for(const feature of Object.keys(item.features??{}))
   if(!seen.has(feature+'/'+item.id)||item.kind!==profiles[feature]?.kind)return hold('UNDECLARED_FEATURE');
 }
 return {...base,checkedFeatures:seen.size};
}
if(fileURLToPath(import.meta.url)===process.argv[1]){
 try{
  const [action='plan',feature,path]=process.argv.slice(2);
  if(action==='plan')console.log(JSON.stringify({profiles,remote:false,mayActivate:false},null,2));
  else if(action==='schema')console.log(pgReport(feature));
  else if(action==='inspect')console.log(JSON.stringify(sqliteReport(feature,path)));
  else if(action==='compare'){
   const result=compareRecovery(JSON.parse(readFileSync(feature,'utf8')));
   console.log(JSON.stringify(result));
   if(result.state==='HOLD')process.exitCode=2;
  }else throw Error('INVALID_MODE');
 }catch(error){
  console.error(JSON.stringify({state:'HOLD',reason:'INSPECTION_FAILED',type:error.name,mayActivate:false}));
  process.exitCode=2;
 }
}
