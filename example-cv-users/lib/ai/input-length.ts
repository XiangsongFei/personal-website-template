// Presentation only. The request contract still enforces its original UTF-8 byte limits.
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):undefined;

export function visibleCharacterCount(...values:readonly string[]):number|undefined {
  // Older engines cannot promise grapheme counts; never present a code-point estimate as exact.
  if(!segmenter)return values.some(Boolean)?undefined:0;
  let count=0;
  for(const value of values)for(const _ of segmenter.segment(value))count++;
  return count;
}
