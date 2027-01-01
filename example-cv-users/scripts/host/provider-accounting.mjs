// Read-only fourth-batch handoff. No SQLite mutation, network, provider or signer.
// The original three-dollar policy is retained in trial3-close.mjs.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {plan} from './trial3-close.mjs';

const historical=Object.freeze({batch:'third',calls:32,originalCapNanoUSD:3000000000,
 approvedNanoUSD:3550000000,occupiedNanoUSD:3544528000,unallocatedNanoUSD:5472000});
const increment=Object.freeze({approvedNanoUSD:5000000000,requestLimit:100});
const dispatch=Object.freeze({mayDispatch:false,releasedNanoUSD:0,actualTotalNanoUSD:null});
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const digest=x=>createHash('sha256').update(x).digest('hex');
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(s);
const requireThat=(value,code)=>{if(!value)throw Error(code);};
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
 Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const states=new Set(['reserved','pending','unknown','observed','unusable','failed','rejected']);
function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 requireThat(value===null||['boolean','string'].includes(typeof value)||integer(value),'INVALID_FIELD');
 return JSON.stringify(value);
}
const hold=(reason,summary={})=>({...dispatch,historical,...summary,status:'HOLD',reason});

// Reuse the existing two-book matching and late-invoice contract, deliberately
// excluding projected reductions from all spending and eligibility calculations.
export function accountThird(input){
 if(!input)return hold('DETAIL_REQUIRED');
 requireThat(input.batch==='third'&&input.calls===historical.calls&&input.held===historical.occupiedNanoUSD,'WRONG_BASE');
 const detail=plan(input);
 if(detail.state==='DETAIL_REQUIRED')return hold('DETAIL_REQUIRED');
 const {api,workspace,preflights}=input;
 requireThat(Array.isArray(preflights)&&preflights.length>0&&new Set(preflights).size===preflights.length&&
  preflights.every(key=>api.some(row=>row.attempt===key)),'PREFLIGHT_MAPPING');
 const attempts=new Map(api.map(row=>[row.attempt,row]));
 for(const row of [...api,...workspace]){
  requireThat(states.has(row.state)&&integer(row.hold)&&row.hold>0,'REQUEST_STATE');
  requireThat(row.estimate==null||integer(row.estimate)&&row.estimate<=row.hold,'ESTIMATE_REVIEW');
  // Only independently mapped final request receipts enter the subtotal.
  requireThat(row.billed==null&&row.receipt==null,'USE_SEPARATE_RECEIPTS');
 }
 const pending=api.filter(a=>!detail.proposals.some(line=>line.attempt===a.attempt));
 const unknown=pending.filter(a=>['reserved','pending','unknown'].includes(a.state)).length;
 const billed=detail.proposals.reduce((v,row)=>v+row.billed,0);
 const summary={
  preflights:preflights.length,businessAttempts:api.length-preflights.length,
  distinctRequests:detail.distinctRequests,attemptsBeyondFirst:api.length-detail.distinctRequests,
  apiHeldNanoUSD:input.apiHeld,workspaceHeldNanoUSD:input.workspaceHeld,
  workspaceEntries:workspace.length,unmatched:detail.unmatchedWorkspace,unresolved:pending.length,unknown,
  possibleDuplicates:detail.duplicateCandidates.length,states:detail.groups,
  finalInvoices:detail.proposals.length,verifiedSubtotalNanoUSD:detail.proposals.length?billed:null,
  actualTotalNanoUSD:pending.length||detail.unmatchedWorkspace?null:billed,
 };
 if(detail.unmatchedWorkspace)return hold('UNMATCHED_WORKSPACE',summary);
 // A matching attempt can have different holds in its mirror. Neither is deducted.
 for(const row of workspace){
  const a=attempts.get(row.attempt);
  if(!a.providerRef||a.providerRef!==row.providerRef||a.state!==row.state)return hold('MIRROR_REVIEW',summary);
 }
 const sort=(a,b)=>a.attempt===b.attempt?0:a.attempt<b.attempt?-1:1;
 if(api.some(row=>row.state==='observed'&&!row.providerRef))return hold('MISSING_RESPONSE_LINK',summary);
 const accountedDigest=digest(canonical({format:'example-cv-third-v1',historical,
  api:[...api].sort(sort),workspace:[...workspace].sort(sort),
  receipts:[...(input.receipts??[])].sort(sort),preflights:[...preflights].sort(),
  apiHeld:input.apiHeld,workspaceHeld:input.workspaceHeld}));
 return hold('MAC_SIGNOFF_REQUIRED',{...summary,accountedDigest});
}

const approvals=['allAttemptsChecked','booksChecked','duplicatesChecked','unknownsRetained',
 'noOutstandingMismatch','dispatchPaused','singleBatchConfirmed','approved','enabled'];
const statementKeys=['purpose','batchId','accountedDigest','approvedNanoUSD','requestLimit',...approvals];
// Stable serialization for an external, independent operator. No signing key
// or raw ledger row is accepted by this function.
export function signingBytes(statement){
 requireThat(exact(statement,statementKeys),'SIGNOFF_SCHEMA');
 return Buffer.from(canonical(statement),'utf8');
}

export function providerHandoff(input,authorization,trustedPublicKey,registry){
 const result=accountThird(input);
 if(!result.accountedDigest||!authorization)return result;
 const reject=reason=>({...result,reason});
 if(!exact(authorization,['statement','signature']))return reject('INVALID_AUTHORIZATION');
 const {statement:s,signature}=authorization;
 if(!exact(s,statementKeys)||s.purpose!=='ecv.mac.third-review.fourth-batch.v1'||
  !uuid(s.batchId)||s.accountedDigest!==result.accountedDigest||
  s.approvedNanoUSD!==increment.approvedNanoUSD||s.requestLimit!==increment.requestLimit||
  !approvals.every(field=>s[field]===true))return reject('APPROVAL_REQUIRED');
 if(trustedPublicKey?.type!=='public'||trustedPublicKey.asymmetricKeyType!=='ed25519'||
   typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/u.test(signature)||
   !verify(null,signingBytes(s),trustedPublicKey,Buffer.from(signature,'base64')))return reject('SIGNATURE_REQUIRED');
 if(!exact(registry,['schema','prior'])||registry.schema!=='ecv-fourth-slot-v1')return reject('REGISTRY_REQUIRED');
 const providerBatch={batchId:s.batchId,...increment,accountedDigest:s.accountedDigest,approved:true,enabled:true};
 if(registry.prior!==null){
  if(canonical(registry.prior)!==canonical(providerBatch))return reject('BATCH_ALREADY_BOUND');
  return {...result,reason:'ALREADY_RECORDED',status:'REPLAY_NO_CHANGE'};
 }
 return {...result,reason:'OPERATOR_REVIEW_ONLY',status:'READY_FOR_MAC_REVIEW',providerBatch};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const args=process.argv.slice(2);
  requireThat([0,1,4].includes(args.length),'ARGUMENTS');
  const read=p=>JSON.parse(readFileSync(p,'utf8'));
  const input=args.length?read(args[0]):null;
  let out;
  if(args.length===4){
   const key=readFileSync(args[2],'utf8');
   requireThat(/^-----BEGIN PUBLIC KEY-----[\s\S]*-----END PUBLIC KEY-----\s*$/u.test(key)&&!key.includes('PRIVATE'),'PUBLIC_KEY_ONLY');
   out=providerHandoff(input,read(args[1]),createPublicKey(key),read(args[3]));
  }else out=accountThird(input);
  console.log(JSON.stringify(out,null,2));
  if(out.status==='HOLD')process.exitCode=2;
 }catch(error){
  const reason=/^[A-Z0-9_]{1,60}$/u.test(error.message)?error.message:'LOCAL_INPUT_ERROR';
  console.log(JSON.stringify(hold(reason)));
  process.exitCode=2;
 }
}
