import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {copyFileSync,mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTrialStore} from '../lib/recruitment-review/trial-engine.mjs';
import {addressStore} from '../lib/company/address.mjs';
import {createCompanyEngine} from '../lib/company/service.mjs';
import {comparePoint,inspect} from '../scripts/rehearsal/portfolio-coverage.mjs';
import {compareRecovery,profiles,pgReport,sqliteReport} from '../scripts/rehearsal/optional-coverage.mjs';

const digest=()=>createHash('sha256').update(id()).digest('hex');
function local(t){
 const file=join(mkdtempSync(join(tmpdir(),'ecv-coverage-')),'source.sqlite');
 const db=new DatabaseSync(file);
 t.after(()=>db.close());
 const storage={
  sql:{exec:(q,...values)=>({toArray:()=>db.prepare(q).all(...values)})},
  transactionSync(fn){
   db.exec('BEGIN');
   try{const value=fn();db.exec('COMMIT');return value;}
   catch(error){db.exec('ROLLBACK');throw error;}
  },
 };
 return {file,db,storage};
}
test('real deployed schemas remain readable; selecting a missing provider contract blocks',t=>{
 const {storage,file,db}=local(t);
 createTrialStore(storage);
 assert.ok(inspect('recruitment',file).tables>=6);
 if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='provider_allocation'").get()){
  assert.equal(sqliteReport('provider',file).pending,0);
  db.exec('DROP TABLE provider_allocation');
 }
 assert.throws(()=>sqliteReport('provider',file),/INCOMPLETE_FEATURE/);
});
test('real company schema uses private source media and re-derivation, not a fictional blob table',t=>{
 const {storage,file}=local(t);
 createCompanyEngine(storage);
 const original=readFileSync(file);
 assert.equal(sqliteReport('companyMedia',file).contract,true);
 assert.deepEqual(readFileSync(file),original);
 assert.deepEqual(profiles.companyMedia.generated,['thumb','detail']);
});
test('actual release authority: an earlier SQLite snapshot cannot confirm a later withdrawal',t=>{
 const {storage,file,db}=local(t);
 const run=addressStore(storage);
 const g={org:id(),slug:'testing-lagoon',epoch:1,validUntil:Date.now()+60000,active:true,confirmed:true};
 const action=(action,version,publicationId=null)=>run(g,{action,request:id(),version,publicationId});
 action('publish',1,id());
 const saved=file+'.snapshot';
 copyFileSync(file,saved);
 const active=sqliteReport('companyPool',saved);
 assert.deepEqual(active,sqliteReport('companyPool',file));
 action('withdraw',2);
 const retired=sqliteReport('companyPool',file);
 assert.notEqual(retired.frontier,active.frontier);
 const input=base();
 const item={kind:'directory',id:digest(),size:1,digest:active.frontier,features:{companyPool:active}};
 input.source.inventory.push(item);
 input.copy.inventory.push(structuredClone(item));
 input.features=[{feature:'companyPool',id:item.id}];
 const external={current:retired.frontier,receipt:digest(),independent:true,reconciled:true};
 input.authority.frontiers={['companyPool/'+item.id]:external};
 assert.equal(compareRecovery(input).reason,'STALE_AUTHORITY');
 db.exec('DELETE FROM website_address_log');
 assert.throws(()=>sqliteReport('companyPool',file),/ADDRESS_EVENT_MISMATCH/);
});
function base(){
 const point=digest();
 const inventory=[{kind:'pg',id:digest(),size:78,digest:digest()}];
 return {required:['pg'],source:{point,sealed:true,inventory,pending:0},
  copy:{point,readBack:true,inventory:structuredClone(inventory),pending:0},
  authority:{point,external:true,evidence:digest(),media:true,address:true,contact:true,
    approval:true,budget:true,currentEpoch:true,readerStopped:true,writerStopped:true}};
}
test('legacy scope is unchanged; selected projections cannot disappear or authorize activation',()=>{
 const input=base();
 assert.deepEqual(compareRecovery(input),comparePoint(input));
 assert.match(pgReport('fifth'),/fifth_photo_until/);
 assert.match(pgReport('personalPool'),/s5_release_log/);
 assert.throws(()=>pgReport('arbitrary'));
 const pg=input.source.inventory[0];
 const fifth={contract:true,pending:0,frontier:digest(),files:1,slots:1};
 pg.features={fifth};
 assert.equal(compareRecovery(input).state,'HOLD');
 input.features=[{feature:'fifth',id:pg.id}];
 const record={current:fifth.frontier,receipt:digest(),independent:true,reconciled:true};
 input.authority.frontiers={['fifth/'+pg.id]:record};
 assert.equal(compareRecovery(input).state,'HOLD');
 input.copy.inventory=structuredClone(input.source.inventory);
 assert.equal(compareRecovery(input).state,'READY_FOR_MANUAL_REVIEW');
 assert.equal(compareRecovery(input).mayActivate,false);
 for(const change of [
  x=>x.features.push(x.features[0]),x=>{x.authority.readerStopped=false;},
  x=>{x.source.inventory[0].features.fifth.pending=1;},
  x=>{x.copy.inventory[0].features.fifth.files=0;},
  x=>{x.authority.frontiers['fifth/'+pg.id].receipt=fifth.frontier;},
  x=>{x.copy.inventory[0].features.personalPool=fifth;},
  x=>{x.copy.readBack=false;},x=>{x.copy.pending=1;},
 ]){
  const copy=structuredClone(input);change(copy);
  assert.equal(compareRecovery(copy).state,'HOLD');
 }
});
for(const [feature,flags]of [['provider',['ledgerReconciled']],['companyMedia',['revokedDenied','thumbChecked','detailChecked']]]){
 test(feature+' requires explicit independent review of every active proof',()=>{
  const input=base(),item={id:digest(),kind:profiles[feature].kind,digest:digest(),size:1234};
  item.features={[feature]:{contract:true,pending:0,frontier:item.digest}};
  input.source.inventory.push(item);input.copy.inventory.push(structuredClone(item));
  input.features=[{feature,id:item.id}];
  const control={independent:true,reconciled:true,current:item.digest,receipt:digest()};
  for(const flag of flags)control[flag]=true;
  input.authority.frontiers={[feature+'/'+item.id]:control};
  assert.equal(compareRecovery(input).state,'READY_FOR_MANUAL_REVIEW');
  for(const flag of flags){
   control[flag]=false;
   assert.equal(compareRecovery(input).state,'HOLD');
   control[flag]=true;
  }
  item.features[feature].pending=1;
  assert.equal(compareRecovery(input).state,'HOLD');
 });
}
