// Unit tests of the comparison rules only. These fabricated samples are never
// validation evidence and do not represent a database or an application run.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {comparePrivatePilot} from './private-pilot-observations.mjs';
import {compareActivation} from './staging-activation-observations.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
function account(tag){
  const site=sha(tag+'-site');
  const stored={},values={};
  for(const key of ['introduction','profile','education','experience','projects','skills','awards','contact','links','site-text']){
    values[key]={zh:sha(tag+key+'zh'),en:sha(tag+key+'en')};
    stored[key]={...values[key],revision:1,receipt:sha(tag+key)};
  }
  return {site,owner:sha(tag),session:sha(tag+'-sid'),
    login:{confirmed:true,currentSession:true,method:'password',proofConsumed:1,workspaces:1,
      site,newSession:sha(tag+'-next'),afterLoginSite:site},
    workspace:{state:'private',site,creationEnabled:false,activationPosts:0,activations:0,publication:'unpublished',snapshot:null},
    stored,saveReceipts:structuredClone(stored),afterRelogin:structuredClone(stored),
    reload:{site,values},relogin:{site,values},savedPreview:{site,values},
    expiry:{afterMs:301000,authActive:true,grantActive:false,renewed:false,saveStatus:403,
      successNotice:false,editsInPage:true,autoRecovered:false,after:structuredClone(stored)},
    lostReply:{section:'introduction',receipt:stored.introduction.receipt,originalKey:true,committedWrites:1}};
}

test('offline private comparisons require both owners, all locales and independent expiry observations',()=>{
  const accounts=['a','b'].map(account);
  const evidence={accounts,outside:{admitted:false,workspaceCreated:false,reads:0,writes:0},
    stage33:{passwordChangePriorGrant:false,recoveryPriorGrant:false,priorSessionReissued:false,
      nonPilotChangeCompleted:true,nonPilotRecoveryCompleted:true},
    restore:{separateTarget:true,closed:true,sourceLogins:0,oldGrants:0,
      sites:accounts.map(({site,stored})=>({site,stored}))}};
  comparePrivatePilot(evidence);
  for(const mutate of [
    x=>{x.accounts[0].site=x.accounts[1].site;},
    x=>{x.accounts[0].login.newSession=x.accounts[1].session;},
    x=>{delete x.accounts[0].stored.links;},
    x=>{
      const row=x.accounts[0];
      for(const source of [row.stored,row.saveReceipts,row.afterRelogin,row.expiry.after])
        source.links.zh=source.profile.zh;
      for(const view of [row.reload,row.relogin,row.savedPreview])
        view.values.links.zh=view.values.profile.zh;
    },
    x=>{x.accounts[0].savedPreview.values.profile.zh=sha('different');},
    x=>{x.accounts[0].expiry.authActive=false;},
    x=>{x.accounts[0].expiry.grantActive=true;},
    x=>{x.accounts[1].workspace.activationPosts=1;},
    x=>{x.accounts[1].lostReply.committedWrites=2;},
    x=>{x.outside.reads=1;},
    x=>{x.stage33.recoveryPriorGrant=true;},
    x=>{x.restore.closed=false;},
  ]){
    const changed=structuredClone(evidence);
    mutate(changed);
    assert.throws(()=>comparePrivatePilot(changed),assert.AssertionError);
  }
});

function sample(sameOwner){
  const connection={writer:'w1',reader:'reader'};
  const before=owner=>({owner,site:'site-'+owner,session:'sid-'+owner,origin:'stage39',siteCount:1,
    history:sha(owner+'history'),bilingualDrafts:sha(owner+'draft'),revisions:2,
    publication:{state:'unpublished',snapshot:null,revision:0},setup:{domains:[],settings:[],receipts:[]}});
  const a=before('a'),b=before('b');
  const {site,owner,session}=a;
  const requestId='11111111-1111-4111-8111-111111111111';
  const request={requestId,name:'Demo',slug:'pilot',contentLanguage:'zh'};
  const competingRequest={...request,requestId:'22222222-2222-4222-8222-222222222222'};
  const receipt={site,owner,session,requestId,fingerprint:sha('ecv.owner_setup.v1\nDemo\npilot\nzh\n')};
  const after={...a,setup:{domains:[{site,slug:'pilot',hostname:'pilot.sites.example.test',primary:true,verified:false,
    kind:'test',state:'reserved'}],settings:[{site,defaultLocale:'zh'}],receipts:[receipt]}};
  const created={state:'created',siteId:site,requestId};
  return {request,competingRequest,
    winner:{...connection,before:a,after,initialStatus:{state:'private',siteId:site,creationEnabled:true},
      ready:{state:'ready',siteId:site,name:'Demo',slug:'pilot',contentLanguage:'zh'},
      retry:{lostReply:true,resolve:created,replay:created,changedInput:'conflict',
        anotherKey:'conflict',unknownKey:'unknown',committedActivations:1}},
    loser:{...connection,writer:'w2',before:b,after:structuredClone(b)},
    overlap:{concurrent:true,otherWriter:'w2',first:{owner,request,reply:created},
      second:sameOwner?{owner,request,reply:created}:{owner:'b',request:competingRequest,reply:{state:'conflict'}},
      committedActivations:1},
    rollback:{...connection,attempt:{site:b.site,failedAt:'receipt',transaction:'aborted',
      domainAttempted:true,settingsAttempted:true},after:structuredClone(b)},
    stop:{...connection,status:{state:'private',siteId:b.site,creationEnabled:false},
      fresh:{state:'closed'},existing:created,winner:after,loser:b},
    exit:{...connection,reader:'new-reader',phaseOne:{closed:true,sessions:0,scope:0,logins:0},stagingClosed:[true],
      reconciliation:{original:{...receipt,result:'receipt_matched'},changedSession:'unknown',
        changedFingerprint:'unknown',loser:'unknown'},winner:after,loser:b}};
}

test('offline activation comparisons reject partial writes, changed drafts and unproven closure',async()=>{
  const evidence={sameKey:sample(true),sameSlug:sample(false)};
  await compareActivation(evidence);
  for(const mutate of [
    x=>{x.sameKey.overlap.concurrent=false;},
    x=>{x.sameKey.winner.after.site='new-site';},
    x=>{x.sameKey.winner.after.history=sha('different');},
    x=>{x.sameKey.overlap.committedActivations=2;},
    x=>{x.sameSlug.overlap.second.reply={state:'unknown'};},
    x=>{x.sameSlug.rollback.after.setup.domains.push({});},
    x=>{x.sameSlug.stop.fresh={state:'created'};},
    x=>{x.sameKey.rollback.writer='third';},
    x=>{x.sameSlug.stop.writer='third';},
    x=>{x.sameKey.exit.writer='third';},
    x=>{x.sameKey.winner.reader=x.sameKey.overlap.otherWriter;},
    x=>{x.sameSlug.overlap.otherWriter='unrelated';},
    x=>{x.sameSlug.exit.reader=x.sameSlug.exit.writer;},
    x=>{x.sameSlug.exit.reader=x.sameSlug.loser.writer;},
    x=>{x.sameKey.exit.reader=x.sameKey.stop.reader;},
    x=>{x.sameSlug.exit.reconciliation.original.session='changed';},
    x=>{x.sameSlug.exit.stagingClosed=[];},
    x=>{x.sameSlug.exit.phaseOne.sessions=1;},
  ]){
    const changed=structuredClone(evidence);
    mutate(changed);
    await assert.rejects(compareActivation(changed),assert.AssertionError);
  }
});
