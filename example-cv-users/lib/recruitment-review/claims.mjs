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
// Benefits can be promises even without money or numbers. Compare whole
// clauses so a reference to housing cannot establish price or eligibility.
const perks=[
 /弹性工时|弹性工作|弹性办公|落户支持|落户协助|签约奖励|签约金|入职奖励|搬迁补助|搬迁支持|食宿|膳宿|住宿|宿舍|住处|住房|公寓|餐食|工作餐|餐饮|供餐|三餐|[早午晚]餐|包[食吃住餐]|管[吃住饭]|食堂|包饭|包伙|伙食|餐补|房补|车补|班车|接送|报销|带薪|年假|双休|调休|五险|社保|公积金|保险|津贴|补助|分红|股票|期权|团建|健身|体检|免费|零费用|无偿|全额承担|享有|享受/u,
 /\b(?:flexible (?:working )?(?:hours|schedule|working arrangements)|signing (?:incentive|bonus)|relocation (?:assistance|support|package|expenses)|perks?|accommodations?|accomodations?|housing|lodging|dorm(?:itor(?:y|ies))?s?|room (?:and|&) board|meals?|lunch(?:es)?|breakfasts?|dinners?|catering|shuttles?|transportation|insurance|pension|pto|paid (?:time off|leave|vacation|holidays?|training)|vacation|leave allowance|allowances?|reimburse\w*|subsid(?:y|ies|i[zs]ed)|stock options?|gym|complimentary|free|at no (?:cost|charge)|company[- ]paid|employer[- ]paid)\b/u
]
function benefitClauses(text){
 return text.split(/[\n。；;!?！？]|\.(?:\s+|$)/u).map(normalize)
  .filter(s=>perks.some(pattern=>pattern.test(s)))
  .map(s=>{
   // Whitelist only complete equivalents. Never erase restrictions like
   // "on weekends", "may", "not", "subsidised" or "after probation".
   if(/^(?:包吃包住|包食宿|包吃住|免费提供食宿|提供免费食宿|免费食宿)$/u.test(s))return '提供免费食宿'
   if(/^(?:包住|免费提供住宿|提供免费住宿|免费住宿)$/u.test(s))return '提供免费住宿'
   if(/^(?:free|complimentary) (?:accommodations?|lodging|housing)(?: (?:is |are )?(?:provided|included))?$/u.test(s))return 'free accommodation'
   return s
  })
}
function unsupportedBenefit(source,text){
 const pool=benefitClauses(source)
 return benefitClauses(text).some(line=>{
  const at=pool.indexOf(line)
  if(at<0)return true
  pool.splice(at,1)
  return false
 })
}
function claims(text){
 return text.split(/[\n。；;!?！？]|\.(?:\s+|$)/u).map(normalize)
  .filter(s=>s&&(money.test(s)||role.test(s)||polarity.test(s))).sort()
}
export function editChangedClaim(original,edited,source=original){
 return unsupportedBenefit(source,edited)||JSON.stringify(claims(original))!==JSON.stringify(claims(edited))
}
export function unsupportedAmounts(source,generated,benefitSource=source){
 // Do not require a summary to repeat every number. Each generated numeric
 // or monetary clause must have direct, local evidence, including its unit.
 if(unsupportedBenefit(benefitSource,generated))return true
 const pool=claims(source).filter(x=>money.test(x))
 return claims(generated).filter(x=>money.test(x)).some(line=>{
  const at=pool.indexOf(line)
  if(at<0)return true
  pool.splice(at,1)
  return false
 })
}
