// Match on a derived string only. Never rewrite the cited sentence.
export function explicitModals(value) {
 // Consume only a modal with its own head noun. Preserve a second subject.
 return value
  .replace(/\bnot (?:a|an) (?:required|mandatory|essential|compulsory) (?:skill|tool|language|qualification|criterion|condition|credential|certificate|prerequisite|requirement)\b/giu,'not required')
  .replace(/\b(?:is|are|remains?) (?:a |an )?(?:mandatory |essential )?(?:prerequisites?|requirements?)\b/giu,'is required')
  .replace(/(?:为|属于|是)(?:硬性|强制性)(?:要求|条件)/gu,(m,i,s)=>/(?:不|非|未|并非|并不|不能)$/u.test(s.slice(0,i))?m:'必须');
}
export function qualificationMarkers(value) {
 return explicitModals(value)
  .replace(/\bnot (?:a must|obligatory|a hard requirement)\b/giu,'not required')
  .replace(/(?:并非|不是)(?:硬性|强制性)(?:要求|条件)/gu,'不要求')
  .replace(/\b(?:is|are|would be) (?:advantageous|a welcome addition|a distinct advantage)\b/giu,'is preferred')
  .replace(/\b(?:is|are) obligatory\b/giu,'is mandatory')
}
