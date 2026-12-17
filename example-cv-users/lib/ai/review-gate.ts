// Reuse the existing 65-character boundary for both keyboard and pointer.
export function needsTranslationReview(current:string, text:string, notes?:readonly string[]){
  return !!current || !!notes?.length || text.length>65;
}
