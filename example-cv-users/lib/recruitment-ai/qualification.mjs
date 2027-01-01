// Match on a derived string only. Never rewrite the cited sentence.
export function qualificationMarkers(value) {
 return value
  .replace(/\bnot (?:a must|obligatory|a hard requirement)\b/giu,'not required')
  .replace(/(?:并非|不是)(?:硬性|强制性)(?:要求|条件)/gu,'不要求')
  .replace(/\b(?:is|are|would be) (?:advantageous|a welcome addition|a distinct advantage)\b/giu,'is preferred')
  .replace(/\b(?:is|are) obligatory\b/giu,'is mandatory')
}
