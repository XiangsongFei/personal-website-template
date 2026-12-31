// Conservative claim binding, not a free-form equivalence or hiring judgement.
// Keep the unit, currency, subject, scope and polarity in the same clause.
// A reviewer may save a changed clause as a private edit but must correct it
// or generate again from revised source material before it can be adopted.
const money=/\p{Sc}|\d|薪|福利|币|补贴|奖金|提成|报酬|[零一二三四五六七八九十百千万亿两]+元|\b(?:salary|pay|stipend|bonus|commission|benefits?|compensation|allowance|wages?|equity)\b/iu
const role=/主导|参与|主管|负责|协助|岗位|职位|经理|工程师|总监|实习生|\b(?:role|title|manager|director|lead|led|assisted|owned|intern|analyst|engineer|designer|officer|developer|supervisor|head|applicant|candidate)\b/iu
const polarity=/禁止|未说明|未提供|无须|无需|不|必须|可选|加分|优先|要求|应当|不得|严禁|必备|\b(?:no|not|never|must|optional|preferred|required|prohibited|mandatory|essential|may|only|unless|neither|nor|cannot|without|forbidden|desirable)\b|n['’]t\b/iu
const normalize=s=>s.normalize('NFKC').toLowerCase().trim()
 .replace(/\b(?:rmb|cny)\b|人民币/gu,' cny ')
 .replace(/\bus dollars?\b|美元/gu,' usd ')
 .replace(/\bper month\b|\/month\b/gu,' monthly ')
 .replace(/\bper annum\b|\bper year\b/gu,' annually ')
 .replace(/\bmandatory\b/gu,'required')
 .replace(/\s+/gu,' ').trim()
function claims(text){
 return text.split(/[\n。；;!?！？]|\.(?:\s+|$)/u).map(normalize)
  .filter(s=>s&&(money.test(s)||role.test(s)||polarity.test(s))).sort()
}
export function editChangedClaim(original,edited){
 return JSON.stringify(claims(original))!==JSON.stringify(claims(edited))
}
export function unsupportedAmounts(source,generated){
 // Do not require a summary to repeat every number. Each generated numeric
 // or monetary clause must have direct, local evidence, including its unit.
 const pool=claims(source).filter(x=>money.test(x))
 return claims(generated).filter(x=>money.test(x)).some(line=>{
  const at=pool.indexOf(line)
  if(at<0)return true
  pool.splice(at,1)
  return false
 })
}
