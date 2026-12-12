// Review-only comparisons for independently collected, pseudonymized observations.
// No I/O, database client, credentials, SQL rendering or admission verdict.
import assert from 'node:assert/strict';
import {textSections} from '../../lib/editor/resume-text.ts';

const digest=value=>assert.match(value,/^[0-9a-f]{64}$/);
const distinct=(a,b)=>{digest(a);digest(b);assert.notEqual(a,b);};

export function comparePrivatePilot({accounts,outside,stage33,restore}){
  assert.equal(accounts.length,2);
  const [a,b]=accounts;
  for(const key of ['owner','site','session'])distinct(a[key],b[key]);
  assert.equal(new Set(accounts.flatMap(x=>[x.session,x.login.newSession])).size,4);
  const sections=['introduction',...textSections].sort();
  const markers=new Set();
  for(const account of accounts){
    const {site,session,login,stored,expiry}=account;
    distinct(session,login.newSession);
    assert.deepEqual(login,{confirmed:true,currentSession:true,method:'password',
      proofConsumed:1,workspaces:1,site,newSession:login.newSession,afterLoginSite:site});
    assert.deepEqual(account.workspace,{state:'private',site,creationEnabled:false,
      activationPosts:0,activations:0,publication:'unpublished',snapshot:null});
    assert.deepEqual(Object.keys(stored).sort(),sections);
    for(const key of sections){
      // Distinct test markers in both languages for every account and section.
      const row=stored[key];
      distinct(row.zh,row.en);
      markers.add(row.zh);
      markers.add(row.en);
      assert.ok(Number.isSafeInteger(row.revision)&&row.revision>0);
      digest(row.receipt);
      assert.deepEqual(Object.keys(row).sort(),['en','receipt','revision','zh']);
    }
    assert.deepEqual(account.saveReceipts,stored);
    assert.deepEqual(account.afterRelogin,stored);
    for(const view of ['reload','relogin','savedPreview']){
      const values=Object.fromEntries(sections.map(key=>[key,{zh:stored[key].zh,en:stored[key].en}]));
      assert.deepEqual(account[view],{site,values});
    }
    assert.ok(Number.isSafeInteger(expiry.afterMs)&&expiry.afterMs>300000);
    assert.deepEqual(expiry,{afterMs:expiry.afterMs,authActive:true,grantActive:false,
      renewed:false,saveStatus:403,successNotice:false,editsInPage:true,autoRecovered:false,after:stored});
    assert.deepEqual(account.lostReply,{section:'introduction',receipt:stored.introduction.receipt,
      originalKey:true,committedWrites:1});
  }
  assert.equal(markers.size,accounts.length*sections.length*2);
  assert.deepEqual(outside,{admitted:false,workspaceCreated:false,reads:0,writes:0});
  assert.deepEqual(stage33,{passwordChangePriorGrant:false,recoveryPriorGrant:false,
    priorSessionReissued:false,nonPilotChangeCompleted:true,nonPilotRecoveryCompleted:true});
  assert.deepEqual(restore,{separateTarget:true,closed:true,sourceLogins:0,oldGrants:0,
    sites:accounts.map(({site,stored})=>({site,stored}))});
}
