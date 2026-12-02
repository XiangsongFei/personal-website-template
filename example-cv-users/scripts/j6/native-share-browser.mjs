import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {verifySafariDownloadDirectory} from '../j4/safari-download.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {openShareBrowserSuite} from '../s411-share/browser.mjs';
import {createShareResponseAudit} from '../s411-share/response-audit.mjs';

export async function openJ6CRecipientBrowsers({root,origin,auth,worker,evidence,browserBinding,safariDownloadDirectory,token,expiresToken,file,take,record,signal}){
  const screenshots=join(evidence,'screenshots');
  mkdirSync(screenshots,{mode:0o700});
  const audit=createShareResponseAudit({recordCapture:()=>{}});
  const tokens=new Set([token,expiresToken]);
  assert.equal(tokens.size,2);
  for(const value of tokens)audit.registerToken(value);
  if(safariDownloadDirectory)verifySafariDownloadDirectory(safariDownloadDirectory);
  const cleanupTasks=[];
  const gateway=await openS49UsersWorker({root,auth,listenPort:Number(new URL(origin).port),
    makeRuntime:()=>worker,responseAudit:audit,completeResponses:true,
    budget:{http(){}},recordHttp(){},recordDispatched(){},
    async dispatch(request,forward){
      take({worker:1,browser:1});
      return forward();
    }});
  try{
    assert.equal(gateway.origin,origin);
    const browsers=await openShareBrowserSuite({origin,recipientOrigin:origin,root,output:evidence,screenshots,cleanupTasks,
      signal,safariDownloadDirectory,finalEvidence:Boolean(safariDownloadDirectory),
      localDownloadPrompt:Boolean(safariDownloadDirectory),save:(key,value)=>record('browser-detail',{key,value}),networkAudit:audit,playwrightModule:browserBinding.playwright.path});
    return {
      async receive(kind,{revoke}={}){
        let received;
        try{received=await browsers.receive(kind,{token,file},{locale:'en',revoke});}
        catch{throw Error('J6_C_BROWSER_'+kind.toUpperCase()+'_STOP');}
        assert.deepEqual(received,{name:file.name,sha256:file.sha256,bytes:file.bytes.length});
        record('browser',{kind,download:kind==='chrome'?'browser-file':safariDownloadDirectory?'system-file':'browser-blob',...received});
      },
      async audit(){
        if(safariDownloadDirectory)verifySafariDownloadDirectory(safariDownloadDirectory);
        const report=await audit.scan(tokens);
        assert.ok(report.browsers.chrome>0&&report.browsers.safari>0,'J6_C_BROWSER_COVERAGE');
        assert.equal(report.requests,report.scanned,'J6_C_BROWSER_RESPONSE_COUNT');
        assert.deepEqual([report.missing,report.duplicate,report.interrupted,report.unreadable,report.uncorrelated,
          report.pendingResponses,report.matches.length],[0,0,0,0,0,0,0],'J6_C_BROWSER_CAPTURE');
        for(const kind of ['chrome','safari']){
          assert.equal(report.browserCrosscheck[kind].unmatched,0,'J6_C_BROWSER_UNMATCHED_RESPONSE');
        }
        const {responses,completeEmptyNoStore}=report.safariPdfDenials;
        if(safariDownloadDirectory)assert.deepEqual([responses,completeEmptyNoStore],[1,1],'J6_C_SAFARI_DENIED_PDF_CAPTURE');
        record('browser-audit',report);
      },
      async close(){
        try{for(const cleanup of cleanupTasks)await cleanup();}
        finally{assert.equal(await gateway.close(),true,'J6_C_BROWSER_GATEWAY_RETIREMENT');}
      },
    };
  }catch(error){
    try{for(const cleanup of cleanupTasks)await cleanup();}
    finally{await gateway.close();}
    throw error;
  }
}
