// Match on a derived string only. Never rewrite the cited sentence.
const predicate=/\b(?:is|are|remains?) (?:a |an )?(?:mandatory |essential )?(?:prerequisites?|requirements?)(?=\s*(?:[.;,!?]|$)|\s+for\b)/iu;
const qualification=/^(?:an? )?(?:(?:academic|technical|professional|relevant|safety|work|prior|industry|valid|current|driving|forklift|commercial|formal|trade|practical|university|college|language) ){0,2}(?:degree|experience|fluency|certification|certificate|diploma|licen[cs]e|training|education|skill|qualification)$/iu;
export function unresolvedPredicate(text){
 return predicate.test(explicitModals(text));
}
export function explicitModals(value) {
 // Consume only a modal with its own head noun. Preserve a second subject.
 return value
  .replace(/\bnot (?:a|an) (?:required|mandatory|essential|compulsory) (?:skill|tool|language|qualification|criterion|condition|credential|certificate|prerequisite|requirement)\b/giu,'not required')
  .replace(new RegExp(predicate.source,'giu'),(m,i,s)=>{
   // Only unqualified predicates or simple, positive job complements can
   // be normalized. Preserve all other scopes for explicit human review.
   const tail=s.slice(i+m.length).split(/[.!?;\n]/u)[0].trim();
   if(tail&&!/^for (?:this|the|that|both|all) (?:role|job|position|post|placement|roles|jobs|positions)$/iu.test(tail))return m;
   // Recognize complete subjects. Never discard an introductory
   // condition, a denial or a reporting verb before testing the subject.
   const subject=s.slice(0,i).split(/[.!?;\n]/u).at(-1).trim();
   if(/^no\s/iu.test(subject)){
     return qualification.test(subject.slice(3))?'is not required':m;
   }
   if(/^neither\s/iu.test(subject)){
     const choices=subject.slice(8).split(/\s+nor\s+/iu);
     return choices.length>1&&choices.every(x=>qualification.test(x))?'is not required':m;
   }
   return qualification.test(subject)||/^(?:written |spoken |fluent )?(?:English|French|Mandarin|Cantonese|Spanish|Japanese|German|Portuguese)$/iu.test(subject)
     ?'is required':m;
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
