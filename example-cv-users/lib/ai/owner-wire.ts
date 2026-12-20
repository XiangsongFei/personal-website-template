import {deny,exact,uuid} from '../business/protocol.mjs';
import {aiFailures,aiModes,maxInputTokens,maxOutputTokens,parseAiTarget} from './contract.ts';

export const ownerAiMeter='gpt-6.2-sol-standard-30m-v1';
export const ownerAiFastMeter='gpt-6.2-sol-fast-30m-v1';
export type OwnerAiMeter=typeof ownerAiMeter|typeof ownerAiFastMeter;
export const ownerAiOrigin='https://owner-ai.internal.example-cv.com';
export const ownerAiRoutine='owner_ai_admission';
const keys={
  reserve:['requestId','fingerprint','binding','mode','meter'],
  finish:['requestId','fingerprint','permit','state','inputTokens','outputTokens','meter'],
  resolve:['requestId','fingerprint'],
} as const;

const positiveCount=(value:unknown,max:number)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=max;

export function readOwnerAiCall(value:unknown){
  const envelope=exact(value,['action','args']);
  const action:unknown=envelope.action;
  if(action!=='reserve'&&action!=='finish'&&action!=='resolve')return deny('INVALID_INPUT',400);
  const row=exact(envelope.args,keys[action]);
  if(typeof row.requestId!=='string'||!uuid(row.requestId)||typeof row.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(row.fingerprint)||
    action!=='resolve'&&row.meter!==ownerAiMeter&&row.meter!==ownerAiFastMeter)return deny('INVALID_INPUT',400);
  if(action==='reserve'&&(row.meter===ownerAiFastMeter&&row.mode!=='translate'||!aiModes.some(mode=>mode===row.mode)||parseAiTarget(row.binding)===undefined))
    return deny('INVALID_INPUT',400);
  if(action==='finish'){
    const {state,inputTokens,outputTokens}=row;
    if(!uuid(row.permit)||!(state==='complete'?
      positiveCount(inputTokens,maxInputTokens)&&positiveCount(outputTokens,maxOutputTokens):
      (state==='unknown'||state==='failed')&&inputTokens===null&&outputTokens===null))
      return deny('INVALID_INPUT',400);
  }
  return {action,requestId:row.requestId,meter:action==='resolve'?undefined:row.meter};
}

export function readOwnerAiReply(value:unknown,call:ReturnType<typeof readOwnerAiCall>){
  if(!value||typeof value!=='object'||!('state' in value))return deny('RESULT_UNKNOWN',503);
  if(value.state==='reserved'&&call.action==='reserve'){
    const reply=exact(value,['state','permit','meter']);
    if(uuid(reply.permit)&&reply.meter===call.meter&&(reply.meter===ownerAiMeter||reply.meter===ownerAiFastMeter))return reply;
  }else if(value.state==='settled'&&call.action==='finish')return exact(value,['state']);
  else if(['pending','complete','failed','unknown'].some(state=>state===value.state)){
    const reply=exact(value,call.action==='finish'&&value.state==='unknown'&&!('requestId' in value)?['state']:['state','requestId']);
    if(reply.requestId===call.requestId||call.action==='finish'&&value.state==='unknown'&&reply.requestId===undefined)return reply;
  }else if(aiFailures.some(state=>state===value.state))return exact(value,['state']);
  return deny('RESULT_UNKNOWN',503);
}
