import type {AiAccessMode,AiLanguage} from './contract';

// Reuse the existing 65-character boundary for both keyboard and pointer.
export function needsTranslationReview(current:string, text:string, notes?:readonly string[]){
  return !!current || !!notes?.length || text.length>65;
}

export function translationSuggestionLabel(mode:AiAccessMode, locale:AiLanguage, review:boolean){
  if(mode==='closed')return undefined;
  const label=locale==='zh'?(review?'查看译文建议':'采用译文建议'):(review?'Review translation':'Apply translation');
  // Example is local; mock uses synthetic replies; owner requires a real reply.
  return mode==='example'||mode==='mock'?label+(locale==='zh'?' · 合成示例':' · Synthetic example'):label;
}
