// Match on a derived string only. Never rewrite the cited sentence.
export function explicitModals(value) {
 // Consume only a modal with its own head noun. Preserve a second subject.
 return value
  .replace(/\bnot (?:a|an) (?:required|mandatory|essential|compulsory) (?:skill|tool|language|qualification|criterion|condition|credential|certificate|prerequisite|requirement)\b/giu,'not required')
  .replace(/\b(?:is|are|remains?) (?:a |an )?(?:mandatory |essential )?(?:prerequisites?|requirements?)(?=\s*(?:[.;,!?]|$)|\s+for\b)/giu,(m,i,s)=>{
   const subject=s.slice(0,i).split(/[.!?;,\n]|\b(?:but|whereas|however)\b|\b(?:prerequisites?|requirements?)\s+and\b/iu).at(-1).trim();
   if(/^(?:neither\b[^;]*\bnor\b|no\b(?!\s+(?:less|more|fewer|greater)\b))/iu.test(subject))return 'is not required';
   // Unresolved scope cannot safely become a positive predicate.
   return !subject||/\b(?:never|neither|nor|not|no|without|unless|if|whether|except|only if)\b/iu.test(subject)?m:'is required';
  })
  // Match the whole predicate. A negated compound verb must not fall
  // through to a second match on its last character.
  .replace(/(?:并非|(?<!除)非|(?:没有|并未|不|未|没)(?:被|再|能|会)?(?:作为|当作|视为|列为|看作|认定为|设为|定为|属于|是))(?:硬性|强制性)(?:要求|条件)/gu,'不要求')
  .replace(/(?:作为|视为|属于|为|是)(?:硬性|强制性)(?:要求|条件)(?=[，。；！？、\s]|$)/gu,
    (m,i,s)=>/(?:不|非|未|无|免|否|没|不得|若|如果|是否)[^，。；！？]*$/u.test(s.slice(0,i))?m:'必须');
}
export function qualificationMarkers(value) {
 return explicitModals(value)
  .replace(/\bnot (?:a must|obligatory|a hard requirement)\b/giu,'not required')
  .replace(/(?:并非|不是)(?:硬性|强制性)(?:要求|条件)/gu,'不要求')
  .replace(/\b(?:is|are|would be) (?:advantageous|a welcome addition|a distinct advantage)\b/giu,'is preferred')
  .replace(/\b(?:is|are) obligatory\b/giu,'is mandatory')
}
