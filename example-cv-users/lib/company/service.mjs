import {translateCompany,translationAction} from './translation.mjs';
import {deriveAuthorizedPNG} from '../assets/private-derivatives.mjs';
import {trialOrg} from '../recruitment-review/trial.mjs';
import {virtualPlan,virtualSiteRoom,virtualAddressRoom,virtualLive,publisherAllowed} from './virtual.mjs';
import {nativeDirectory,addressRoom}from'./address.mjs'
// One SQL namespace per verified organisation, never per employee.
// No external network, model authority, publication or personal file binding here.
import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {validateBoundedPNG} from '../business/storage-png-validator.node.mjs';
import {emptyCompany,matchId,validCompany,slots,sections} from './model.ts';

const uid=()=>crypto.randomUUID();
const dig=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
import {protectedExhibit,recordStop} from './display-stop.mjs';
function need(value,code='INVALID'){
  if(!value)throw Error(code);
}
export function configuration(env){
  if(env?.ECV_COMPANY_MODE!=='editor-v1'||typeof env.ECV_COMPANY_STORE?.getByName!=='function'||
     typeof env.ECV_COMPANY_SITES!=='string'||env.ECV_COMPANY_SITES.length>32000)return [];
  try{
    const plan=JSON.parse(env.ECV_COMPANY_SITES);
    if(!Array.isArray(plan)||plan.length>64||!plan.every(x=>matchId(x?.org)&&x.org!==trialOrg&&x.virtual===undefined&&typeof x.slug==='string'&&
      /^[a-z][a-z0-9-]{1,46}[a-z0-9]$/.test(x.slug)&&
      !/^(?:admin|hr|ops|cms-admin|www|mail|example-cv|api|company|demo|templates|login|register|support|assets)$/.test(x.slug)&&
      Number.isSafeInteger(x.epoch)&&x.epoch>0&&Number.isSafeInteger(x.validUntil)&&
      (x.editors===undefined||Array.isArray(x.editors)&&x.editors.every(matchId)))||
      new Set(plan.map(x=>x.org)).size!==plan.length||new Set(plan.map(x=>x.slug)).size!==plan.length)return [];
    return plan.filter(x=>x.validUntil>Date.now());
  }catch(error){if(error instanceof SyntaxError)return [];throw error;}
}
export function publicOrigin(env,virtual=false){
  const url=env.ECV_COMPANY_ORIGIN;
  return (virtual?!!virtualPlan(env):env.ECV_COMPANY_PUBLIC==='visitor-v1'&&(nativeDirectory(env)||env.ECV_COMPANY_ADDRESS_MODE===undefined&&typeof env.ECV_COMPANY_REGISTRY?.fetch==='function'))&&
    typeof url==='string'&&/^https:\/\/(?:sites\.example-cv\.com|example-cv\.com|[a-z0-9-]+\.example\.invalid)$/.test(url)?url:'';
}
export function rights(plan,actor,team){
  if(plan?.org===trialOrg){
    return plan.virtual===true&&actor===plan.owner&&team?.org===trialOrg&&team.role==='owner'&&
      team.state==='test_only'&&team.approval===plan.approval&&plan.validUntil>Date.now()
      ?{companySite:true,companyPublish:true,companyWritable:true}:null;
  }
  if(!plan||!matchId(actor)||team?.org!==plan.org||team.state!=='approved'||
    !(Date.parse(team.expires)>Date.now())||!['owner','admin','hr','viewer'].includes(team.role))return null;
  const publish=['owner','admin'].includes(team.role);
  return {companySite:true,companyPublish:publish,companyWritable:publish||
    (team.role==='viewer'&&!!plan.editors?.includes(actor))};
}
export function companyAccess(env,actor,rows){
  const plans=configuration(env);
  if(!Array.isArray(rows))return;
  for(const team of rows){
    delete team.companySite;delete team.companyWritable;delete team.companyPublish;
    const plan=plans.find(x=>x.org===team.org);
    const access=rights(plan,actor,team);
    if(access)Object.assign(team,access);
  }
}
export function room(org){return 'company-site-v1:'+org;}
export async function companyApi(env,actor,cmd,read,trialStatus=null){
  const virtual=cmd.org===trialOrg;
  const plan=virtual?virtualPlan(env):configuration(env).find(s=>s.org===cmd.org);
  if(virtual&&(!publisherAllowed(plan,actor,trialStatus)||cmd.contact===true||cmd.team===true||
      !await virtualLive(env,plan)))return {status:403};
  if(!plan)return {status:404};
  const exhibit=virtual&&(env.ECV_VIRTUAL_EXHIBIT!==undefined||env.ECV_VIRTUAL_STORAGE_STAGE!==undefined);
  // Publication replacement requires its own approved cutover. A draft,
  // withdrawal, removal or explicit address release must remain possible.
  if(exhibit&&cmd.action==='publish')return {status:409};
  const page=cmd.page??0;
  if(!Number.isInteger(page)||page<0||page>1000)return {status:400};
  const orgs=virtual?[{org:trialOrg,role:'owner',state:'test_only',expires:new Date(plan.validUntil).toISOString()}]:
    await read({op:'organizations',page});
  const team=Array.isArray(orgs)&&orgs.find(o=>o.org===plan.org);
  if(virtual)team.approval=plan.approval;
  if(!rights(plan,actor,team))return {status:403};
  const {org,role,expires,state}=team;
  const internal=virtual||nativeDirectory(env)
  const change=['release','cancel'].includes(cmd.action)
  if(change&&(!internal||role!=='owner'||cmd.confirm!==true||cmd.label!==plan.slug))return {status:403}
  const authority=internal?env.ECV_COMPANY_ADDRESSES.getByName(virtual?virtualAddressRoom(plan):addressRoom(plan.slug)):null
  const ref={org,slug:plan.slug,epoch:plan.epoch}
  const address=authority?await authority.directory(ref):null
  if((change||cmd.action==='publish')&&internal&&!address)return {status:409}
  if(internal&&cmd.action==='publish'&&!['held','published','withdrawn'].includes(address.state))return {status:409}
  if(change&&address.applied!==cmd.request&&(
    cmd.action==='cancel'?address.state!=='recovering'||address.days===0:
      !['held','published','withdrawn'].includes(address.state)))return {status:409}
  if(virtual&&protectedExhibit(env)&&(cmd.action==='withdraw'||cmd.action==='release')){
    if(cmd.confirm!==true||!matchId(cmd.request)||!Number.isSafeInteger(cmd.expected))return {status:400};
    const current=await env.ECV_COMPANY_STORE.getByName(virtualSiteRoom(plan)).run(
      {org,role,expires,state,approval:plan.approval},actor,{org,action:'load'},plan.epoch)
    if(current.status!==200)return {status:current.status}
    if(current.body.version!==cmd.expected)return {status:409}
    if(current.body.published&&!await recordStop(env,actor))return {status:503}
  }
  const result=await env.ECV_COMPANY_STORE.getByName(virtual?virtualSiteRoom(plan):room(org)).run(
    {org,role,expires,state,...(virtual?{approval:plan.approval}:{})},actor,cmd,plan.epoch)
  if(virtual&&!await virtualLive(env,plan))return {status:403}
  if(translationAction(cmd.action)&&!virtual&&result.status===200){
    const current=await read({op:'organizations',page});
    if(!Array.isArray(current)||!rights(plan,actor,current.find(o=>o.org===org))?.companyWritable)return {status:403};
  }
  if(!authority||result.status!==200||!result.body?.draft)return result
  if(!address){result.body.ready=false;return result}
  let record=address
  // Only the storage object that inspected the immutable live receipt can
  // assert that a private save cannot change any public image grant.
  const protectedText=virtual&&result.body.textExhibit===true;
  const restrict=!protectedText&&!!result.body.published&&['save','restore','revoke'].includes(cmd.action)
  if(change||cmd.action==='publish'||cmd.action==='withdraw'||restrict){
    try{
      record=await authority.directory(ref,{version:result.body.version,action:restrict?'restrict':cmd.action,request:cmd.request,
       publicationId:result.body.published?.id??null})
    }catch(error){
      console.warn('Company address update not confirmed',error.name)
      return {status:409}
    }
    if(!record)return {status:409}
  }
  result.body.address={state:record.state,days:record.days,until:record.until,owner:role==='owner'}
  result.body.ready=!exhibit&&!protectedText&&result.body.ready&&['held','published','withdrawn'].includes(record.state)
  return result
}

const blank=()=>({version:0,epoch:0,review:null,draft:emptyCompany(),grants:{},live:null});
function assistant(s,cmd){
  const tasks={tagline:'tagline',about:'introduction',strengths:'strengths',product:'business',culture:'culture',careers:'join',translate:null};
  need(Object.hasOwn(tasks,cmd.task)&&['en','zh'].includes(cmd.lang));
  const translate=cmd.task==='translate',field=translate?cmd.field:tasks[cmd.task];
  need(Object.hasOwn(sections,field)&&!['contact','team'].includes(field));
  const lang=cmd.lang;
  const text=s.draft[lang][field].trim();
  need(text,'NO_SOURCE');
  // A simulated extractive editor only. Never invent a translation or a product fact.
  const target=translate?(lang==='en'?'zh':'en'):lang;
  const result=translate?s.draft[target][field].trim():[...new Set(text.split(/\n+/u).map(x=>x.trim()).filter(Boolean))].join('\n');
  need(result,'NO_TRANSLATION');
  return {field,lang:target,source:text,suggestion:result,mode:'simulation'};
}
export function createCompanyEngine(storage){
  const sql=(query,...args)=>storage.sql.exec(query,...args).toArray();
  sql('CREATE TABLE IF NOT EXISTS company_site (k INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  sql('CREATE TABLE IF NOT EXISTS company_media (id TEXT PRIMARY KEY,name TEXT NOT NULL,image TEXT NOT NULL,size INTEGER NOT NULL)');
  sql('CREATE TABLE IF NOT EXISTS company_versions (version INTEGER PRIMARY KEY,at INTEGER NOT NULL,action TEXT NOT NULL,draft TEXT NOT NULL,actor TEXT NOT NULL,receipt TEXT)');
  sql('CREATE TABLE IF NOT EXISTS company_receipts (id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,version INTEGER NOT NULL)');
  sql('CREATE TABLE IF NOT EXISTS company_copy (request TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,task TEXT NOT NULL,at INTEGER NOT NULL,actor TEXT NOT NULL)');
  const state=()=>JSON.parse(sql('SELECT body FROM company_site WHERE k=1')[0]?.body??'null')??blank();
  const assets=()=>sql('SELECT id,name,size FROM company_media ORDER BY rowid DESC');
  const media=id=>sql('SELECT image FROM company_media WHERE id=?',id)[0]?.image;
  // Decode only after grant selection. Limit simultaneous large pixel buffers
  // per company. The queue holds ids only and never caches bytes after return.
  const queue=[];
  let running=0;
  async function derive(read,tier){
    if(running>=2){
      if(queue.length>=64)return null;
      await new Promise(resolve=>queue.push(resolve));
    }else running++;
    try{
      const source=read();
      return source?await deriveAuthorizedPNG(source,tier):null;
    }finally{
      if(queue.length)queue.shift()();
      else running--;
    }
  }
  function handle(plan,actor,access,cmd,origin,expires,teamOwner){
    const s=state(),{action}=cmd;
    need(s.epoch<=plan.epoch,'STALE');
    if(s.epoch!==plan.epoch){
      s.grants={};s.review=null;s.live=null;s.epoch=plan.epoch;
      sql('INSERT OR REPLACE INTO company_site VALUES(1,?)',JSON.stringify(s));
    }
    const view=()=>({
      version:s.version,draft:s.draft,review:s.review,slug:plan.slug,publicOrigin:origin,
      allowed:access.companyWritable,publishable:access.companyPublish,ready:!!origin,
      history:sql('SELECT version,at,action FROM company_versions ORDER BY version DESC LIMIT 50'),
      grants:Object.fromEntries(Object.entries(s.grants).map(([k,v])=>[k,v.asset])),
      assets:assets(),calls:sql('SELECT count(*) AS n FROM company_copy')[0].n,
      published:s.live?.receipt??null,
    });
    if(plan.virtual&&(cmd.contact===true||cmd.team===true))throw Error('DENIED');
    if(action==='overview'){
      const keys=Object.keys(sections).filter(key=>!plan.virtual||!['team','contact','join'].includes(key));
      const filled=lang=>keys.filter(key=>s.draft[lang][key].trim()).length;
      return {version:s.version,publishedVersion:s.live?.receipt?.version??null,
        updated:sql('SELECT at FROM company_versions ORDER BY version DESC LIMIT 1')[0]?.at??null,
        assets:sql('SELECT count(*) AS n FROM company_media')[0].n,fields:keys.length,
        sections:{zh:filled('zh'),en:filled('en')}};
    }
    if(action==='load')return view();
    if(action==='asset'){need(matchId(cmd.id));const image=media(cmd.id);need(image,'MISSING');return {image};}
    if(action==='history'){
      need(Number.isSafeInteger(cmd.target));const row=sql('SELECT draft FROM company_versions WHERE version=?',cmd.target)[0];
      need(row,'MISSING');return {draft:JSON.parse(row.draft)};
    }
    need(access.companyWritable,'DENIED');
    need(matchId(cmd.request)&&Number.isSafeInteger(cmd.expected)&&cmd.expected>=0);
    const hash=dig([actor,plan.epoch,cmd]);
    const prior=sql('SELECT fingerprint,version FROM company_receipts WHERE id=?',cmd.request)[0];
    if(prior){need(prior.fingerprint===hash&&prior.version===s.version,'STALE');return view();}
    need(cmd.expected===s.version,'STALE');
    if(action==='assist'){
      const advice=assistant(s,cmd);
      const copy=sql('SELECT fingerprint FROM company_copy WHERE request=?',cmd.request)[0];
      if(copy)need(copy.fingerprint===hash,'STALE');
      else sql('INSERT INTO company_copy VALUES (?,?,?,?,?)',cmd.request,hash,cmd.task,Date.now(),actor);
      return {...view(),advice};
    }
    const active=slots(s.draft);
    if(action==='save'||action==='restore'){
      let draft=cmd.draft;
      if(action==='restore'){
        need(cmd.confirm===true&&Number.isSafeInteger(cmd.target));
        const prev=sql('SELECT draft FROM company_versions WHERE version=?',cmd.target)[0];
        need(prev,'MISSING');draft=JSON.parse(prev.draft);
      }
      need(validCompany(draft));
      need(!plan.virtual||!draft.teamImage,'DENIED');
      const refs=slots(draft);
      for(const asset of refs.values())need(media(asset),'MISSING');
      // Preserve active publication until explicit update. Removed links close immediately.
      for(const [key,grant] of Object.entries(s.grants))if(refs.get(key)!==grant.asset)delete s.grants[key];
      s.draft=draft;
    }else if(action==='upload'){
      need(typeof cmd.name==='string'&&cmd.name.length<=96&&cmd.name.trim()&&typeof cmd.image==='string'&&cmd.image.length<=700000);
      const bytes=Buffer.from(cmd.image,'base64');
      need(bytes.toString('base64')===cmd.image&&bytes.length<=524288&&
        validateBoundedPNG(bytes,{mime_type:'image/png',maxPixels:1600000}).valid,'BAD_IMAGE');
      need(assets().length<48,'CAP');
      sql('INSERT INTO company_media VALUES(?,?,?,?)',uid(),cmd.name,cmd.image,bytes.length);
    }else if(action==='grant'||action==='revoke'){
      need(access.companyPublish,'DENIED');
      need(cmd.confirm===true&&active.has(cmd.slot)&&active.get(cmd.slot)===cmd.asset);
      if(action==='revoke')delete s.grants[cmd.slot];
      else if(!s.grants[cmd.slot])s.grants[cmd.slot]={asset:cmd.asset,token:uid(),hash:dig(media(cmd.asset))};
    }else if(action==='review'){
      need(s.draft.zh.name.trim()||s.draft.en.name.trim(),'NAME');
      s.review=s.version+1;
    }else if(action==='publish'){
      need(access.companyPublish,'DENIED');
      need(origin&&s.review===s.version&&cmd.confirm===true,'REVIEW');
      const receipt={id:uid(),at:Date.now(),version:s.version+1,team:cmd.team===true,contact:cmd.contact===true};
      const draft=structuredClone(s.draft);
      for(const lang of ['zh','en']){
        if(!receipt.contact)draft[lang].contact='';
        if(!receipt.team)draft[lang].team='';
      }
      // Granting an image does not approve a team release. Clear the public
      // reference and retire the grant before an unchecked release commits.
      if(!receipt.team||plan.virtual){
        delete draft.teamImage;
        delete s.grants.teamImage;
      }
      draft.items=draft.items.filter(x=>x.visible);
      s.live={draft,slug:plan.slug,expires,grants:structuredClone(s.grants),receipt};
    }else if(action==='release'||action==='cancel'){
      need(teamOwner&&cmd.confirm===true&&cmd.label===plan.slug,'DENIED')
      s.live=null
      s.grants={}
    }else if(action==='withdraw'){
      need(access.companyPublish,'DENIED');
      need(cmd.confirm===true&&s.live,'REVIEW');
      s.live=null;
    }else throw Error('INVALID');
    if(action!=='review')s.review=null;
    s.version++;
    sql('INSERT INTO company_versions VALUES(?,?,?,?,?,?)',s.version,Date.now(),action,JSON.stringify(s.draft),actor,
      action==='publish'?JSON.stringify(s.live.receipt):null);
    sql('INSERT INTO company_receipts VALUES(?,?,?)',cmd.request,hash,s.version);
    sql('INSERT OR REPLACE INTO company_site VALUES(1,?)',JSON.stringify(s));
    return view();
  }
  return {
    translate(env,plan,actor,team,cmd){
      return translateCompany(env,plan,actor,cmd,sql,state,()=>rights(plan,actor,team)?.companyWritable);
    },
    run(plan,actor,team,cmd,origin){
      const access=rights(plan,actor,team);
      if(!access||cmd.org!==plan.org)return {status:403};
      try{return {status:200,body:storage.transactionSync(()=>handle(plan,actor,access,cmd,origin,Date.parse(team.expires),team.role==='owner'))};}
      catch(error){
        const code=error.message;
        const status={DENIED:403,STALE:409,MISSING:404,CAP:429,BAD_IMAGE:422,REVIEW:422,NAME:422,INVALID:400,NO_SOURCE:422,NO_TRANSLATION:422};
        if(!Object.hasOwn(status,code))throw error;
        return {status:status[code],body:{code}};
      }
    },
    async visit(plan,publicationId,token,tier='thumb'){
      const {epoch,live,grants,version}=state();
      if(!live||plan.validUntil<=Date.now()||epoch!==plan.epoch||live.slug!==plan.slug||live.expires<=Date.now()||live.receipt.id!==publicationId)return null;
      const links={},publishedSlots=slots(live.draft);
      for(const [slot,grant] of Object.entries(live.grants)){
        if(slot==='teamImage'&&(plan.virtual||live.receipt.team!==true))continue;
        if(grants[slot]?.token!==grant.token||grants[slot].asset!==grant.asset||
           publishedSlots.get(slot)!==grant.asset)continue;
        if(token===grant.token){
          if(!['thumb','detail','check'].includes(tier))return null;
          const read=()=>{
            const s=state(),active=s.grants[slot],pin=s.live?.grants[slot];
            if(s.epoch!==epoch||s.live?.receipt.id!==publicationId||s.live.slug!==plan.slug||
               active?.token!==token||pin?.token!==token||active.asset!==grant.asset||pin.asset!==grant.asset||
               s.live.expires<=Date.now()||plan.validUntil<=Date.now())return null;
            const image=media(grant.asset);
            if(!image||grant.hash!==undefined&&dig(image)!==grant.hash)return null;
            return Buffer.from(image,'base64');
          };
          const stamp=dig([plan.org,epoch,publicationId,slot,token,grant.asset,grant.hash]);
          if(tier==='check')return read()?{stamp,version}:null;
          const bytes=await derive(read,tier);
          if(!bytes||!read())return null;
          return {bytes,tier,stamp,version};
        }
        links[slot]=grant.token;
      }
      if(token)return null;
      return {draft:live.draft,links,receipt:live.receipt,version};
    }
  };
}
