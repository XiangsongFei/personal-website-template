import {compact,compactInterview,edition} from './interview-wire.mjs'
import {Buffer} from 'node:buffer'
import {tasks} from '../recruitment-prompts/instructions.mjs'

const integer=x=>Number.isSafeInteger(x)&&x>=0
function check(ok){if(!ok)throw Error('PROVIDER_EVIDENCE')}
const known=new Set(['gpt-6.2-sol','gpt-6.3-astra'])
export function ceiling(config){
 const {model,priceId,inputRate,outputRate,maxInput,maxOutput}=config
 if(!known.has(model)||!priceId||![inputRate,outputRate,maxInput,maxOutput].every(v=>integer(v)&&v>0)||
    maxOutput>16384||maxInput>100000)throw Error('RATE_CARD_REQUIRED')
 const high=inputRate*maxInput+outputRate*maxOutput
 check(integer(high)&&high<=3000000000)
 return high
}
export function serialize(ctx,rate){
  const {contract,task,source,revision,language}=ctx
  const compressed=compact(ctx,rate)
  const {instructions,schema}=compressed?compactInterview(ctx):ctx
  check(Object.hasOwn(tasks,task)&&source.length&&schema&&instructions)
  const body=JSON.stringify({model:rate.model,store:false,service_tier:'default',instructions,
   input:JSON.stringify({contract,task,revision,language,source}),max_output_tokens:rate.maxOutput,
   reasoning:{effort:'low'},text:{format:{type:'json_schema',name:compressed?edition:'recruitment_material',strict:true,schema}}})
  check(new TextEncoder().encode(body).length+1024<=rate.maxInput)
  return body
}
export async function receive(res,rate){
  if(!res.ok||res.redirected){await res.body?.cancel();throw Error('PROVIDER_HTTP')}
  const parts=[];let size=0
  for await(const chunk of res.body){
   size+=chunk.byteLength
   check(size<=1048576)
   parts.push(chunk)
  }
  const msg=JSON.parse(Buffer.concat(parts).toString('utf8'))
  const input=msg.usage?.input_tokens,output=msg.usage?.output_tokens
  check(msg.model===rate.model&&typeof msg.id==='string'&&msg.id.length>0&&msg.id.length<160&&
   integer(input)&&input>0&&integer(output)&&output>0&&msg.service_tier==='default')
  const estimate=input*rate.inputRate+output*rate.outputRate
  check(integer(estimate))
  const items=Array.isArray(msg.output)?msg.output:[]
  const contents=items.filter(x=>x?.type==='message').flatMap(x=>x.content)
  const truncated=msg.status==='incomplete'&&msg.incomplete_details?.reason==='max_output_tokens'
  const usable=msg.status==='completed'&&items.every(x=>['message','reasoning'].includes(x?.type))&&
   contents.length===1&&contents[0]?.type==='output_text'&&typeof contents[0].text==='string'&&!!contents[0].text.trim()&&input<=rate.maxInput&&output<=rate.maxOutput
  const reason=truncated?'OUTPUT_TRUNCATED':msg.status==='incomplete'?'INCOMPLETE':
    msg.status==='completed'&&(!contents.length||contents[0]?.text==='')?'EMPTY_OUTPUT':'UNUSABLE_OUTPUT'
  return {input,output,estimate,usable,reference:msg.id,text:usable?contents[0].text:null,
    ...(!usable?{reason}:{})}
}
