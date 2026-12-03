import {selectedAiInput,type AiCommand,type AiMode,type AiFailure,type AiReceipt,type AiResult,type AiTarget} from './contract.ts';
import type {AiProvider} from './provider.ts';
import {aiFingerprint} from './fingerprint.ts';

export type Reservation={state:'reserved';permit:string}|{state:'complete'|'failed'|AiFailure};
type Attempt={requestId:string;fingerprint:string;permit:string};
type Usage={input:number;output:number};
export type Settlement=Attempt&(
  {state:'complete';usage:Usage}|{state:'failed'|'unknown';usage:null}
);
export type Admission={
  reserve(command:{requestId:string;fingerprint:string;binding:AiTarget|null;mode:AiMode}):Promise<Reservation>;
  finish(input:Settlement):Promise<boolean>;
  receipt(input:{requestId:string;fingerprint:string}):Promise<AiReceipt|{state:AiFailure}>;
};
export async function suggest(admission:Admission,provider:AiProvider,command:AiCommand):Promise<AiResult>{
  const fingerprint=await aiFingerprint(command),requestId=command.requestId;
  const reserved=await admission.reserve({requestId,fingerprint,binding:command.binding,mode:command.mode});
  if(reserved.state!=='reserved'){
    switch(reserved.state){
      case 'complete':
      case 'failed':return {state:'result-unavailable'};
      default:return {state:reserved.state};
    }
  }
  let output:AiResult;
  try{output=await provider(selectedAiInput(command));}
  catch{output={state:'unknown'};}
  // Keep the entire reserve on any failed/unverified attempt. An uncertain
  // response may still have incurred a fee. Suggestions never enter receipts.
  const attempt={requestId,fingerprint,permit:reserved.permit};
  const settlement:Settlement=output.state==='ready'?{...attempt,state:'complete',usage:output.usage}:
    {...attempt,state:output.state==='unknown'||output.state==='timeout'?'unknown':'failed',usage:null};
  try{
    if(!await admission.finish(settlement))return {state:'unknown'};
  }catch{return {state:'unknown'};}
  return output;
}
