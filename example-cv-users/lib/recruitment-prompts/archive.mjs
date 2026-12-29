// Local migration review only. Legacy outputs never enter the current adoption path.
import {request}from './instructions.mjs';
import {compareText}from './review.mjs';
const taskNames={job_description_generate:'JD_GENERATE',job_description_improve:'JD_OPTIMIZE',job_requirements_extract:'REQUIREMENTS_EXTRACT'};
export const replay=(original,lang,record)=>{
 if(!record||!Object.hasOwn(taskNames,record.purpose)||typeof original!=='string'||!original.trim())throw Error('ARCHIVE_CONTEXT');
 const historical=record.result;
 if(!historical||typeof historical.draft!=='string'||!historical.draft.trim()||!Array.isArray(historical.evidence)||
  !historical.evidence.length||!Array.isArray(historical.review)||historical.evidence.some(x=>!x||typeof x.quote!=='string'||!x.quote.trim()||typeof x.field!=='string'||typeof x.logic!=='string'))throw Error('ARCHIVE_FORMAT');
 const ctx=request(taskNames[record.purpose],lang,'record-'+record.index,[{text:original,scope:'job'}]);
 const result=record.result,issues=new Set(record.issues);
 const cites=result.evidence.map(e=>{
  const src=ctx.source.filter(x=>x.text.includes(e.quote)).map(x=>x.id);
  if(src.length!==1)issues.add('REVIEW_SOURCE');
  if(!original.includes(e.quote))issues.add('QUOTE');
  if(e.field==='preferred'&&/\boptional\b|可选/iu.test(e.quote))issues.add('OPTIONAL_NE_PREFERRED');
  if(e.field==='negative'&&/not (?:been )?(?:specified|provided|supplied)|has been supplied|未(?:提供|说明)/iu.test(e.quote))issues.add('MISSING_NE_NEGATIVE');
  if(e.field==='required'&&/薪|年薪|工资|salary|pay range/iu.test(e.quote))issues.add('COMPENSATION');
  if(e.logic==='nested')issues.add('REVIEW_GROUPS');
  if(e.field==='required'&&!/必须|必需|要求|至少|required|essential|must|mandatory/iu.test(e.quote))issues.add('REVIEW_STRENGTH');
  return {src,quote:e.quote,kind:e.field,logic:e.logic};
 });
 if(compareText(original,result.draft).includes('NUMBERS'))issues.add('REVIEW_NUMBERS');
 return {id:record.index,task:ctx.task,model:record.model,source:ctx.source,draft:result.draft,cites,review:result.review,flags:[...issues],state:'HUMAN_REVIEW',adopted:false};
};
