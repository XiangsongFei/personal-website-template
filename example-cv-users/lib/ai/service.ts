import {reservationTokens,selectedAiInput,type AiCommand,type AiMode,type AiFailure,type AiReceipt,type AiResult,type AiTarget} from './contract.ts';
import type {AiProvider} from './provider.ts';
import {aiFingerprint} from './fingerprint.ts';

export type Reservation={state:'reserved';permit:string}|{state:'complete'|'failed'|AiFailure};
export type Admission={
  reserve(command:{requestId:string;fingerprint:string;binding:AiTarget|null;mode:AiMode}):Promise<Reservation>;
  finish(input:{requestId:string;fingerprint:string;permit:string;state:'complete'|'failed'|'unknown';units:number}):Promise<boolean>;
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
  const ready=output.state==='ready';
  // Keep the entire reserve on any failed/unverified attempt. An uncertain
  // response may still have incurred a fee. Suggestions never enter receipts.
  const units=output.state==='ready'?output.usage.input+output.usage.output:reservationTokens;
  try{
    if(!await admission.finish({requestId,fingerprint,permit:reserved.permit,state:ready?'complete':(output.state==='unknown'||output.state==='timeout')?'unknown':'failed',units}))
      return {state:'unknown'};
  }catch{return {state:'unknown'};}
  return output;
}
