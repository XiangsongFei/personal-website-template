import {createBusinessBinding, businessBinding} from './binding.mjs';
import {createS36RpcTransport} from './s36-rpc-transport.mjs';
import {checkRpc} from './private-rpc.mjs';
import {deny} from './protocol.mjs';
import type {PendingKey} from '../editor/pending-text.ts';
import type {ResumeTextRepository} from './resume-text-service.ts';

export function createResumeTextRepository({project,authIssuer,endpoint,identity,mtls,testOnly=true}: {
  project:string; authIssuer:string; endpoint:string;
  identity:{verifyAccount: (...args: never[]) => unknown}; mtls: Pick<Fetcher,'fetch'>; testOnly?:boolean;
}): ResumeTextRepository & {introductionReceipt(handle:object,key:PendingKey<'introduction'>):Promise<unknown>;
  readPreviewBatch(handle:object):Promise<unknown>} {
  const settings={project,authIssuer,privateOrigin:endpoint,registrarHost:new URL(endpoint).hostname,testOnly};
  const binding=createBusinessBinding(settings);
  const rpc=createS36RpcTransport({scope:businessBinding(binding),project,endpoint,mtls,identity,enabled:true,
    rpcResponseLimit:(name:string)=>name==='read_resume_text_preview'?2_000_000:200_000,
    checkRpc(name:string,input:object) {
      if(name==='get_my_site') return checkRpc(name,input,binding);
      if(!['read_resume_text','read_my_resume_text','save_resume_text','read_resume_text_operation','read_introduction_receipt','read_resume_text_preview'].includes(name))
        deny('INVALID_INPUT',400);
    },
  });
  return {
    mine: handle=>rpc(handle,'get_my_site',{}),
    read: (handle,target,section_key)=>rpc(handle,'read_resume_text',{target,section_key}),
    readCurrent: (handle,section_key)=>rpc(handle,'read_my_resume_text',{section_key}),
    readPreviewBatch: handle=>rpc(handle,'read_resume_text_preview',{}),
    save: (handle,input)=>rpc(handle,'save_resume_text',{input,canonical:JSON.stringify(input)}),
    introductionReceipt:(handle,key)=>rpc(handle,'read_introduction_receipt',{target:key.siteId,operation_id:key.requestId,
      request_digest:key.digest,basis:key.expectedRevision}),
    receipt: (handle,key)=>rpc(handle,'read_resume_text_operation',{target:key.siteId,section_key:key.section,
      operation_id:key.requestId,request_digest:key.digest,basis:key.expectedRevision}),
  };
}
