// Fixed terms from the synthetic kit only. Do not emit submitted text.
const terms=['个人简历','教育经历','工作经历','项目实践','职业发展','Résumé'];
export function searchTrace(expected,runs){
 const joined=runs.join('');
 const count=(s,k)=>s.split(k).length-1;
 const compact=s=>s.replace(/\s+/gu,'');
 const matches=[];
 for(const term of terms){
  const wanted=count(compact(expected),term);
  if(!wanted)continue;
  const unbroken=runs.reduce((n,s)=>n+count(s,term),0);
  const joinedHits=count(joined,term);
  const stripped=count(compact(joined),term);
  const normalized=count(compact(joined).normalize('NFKC'),term);
  const signal=stripped!==wanted?(normalized===wanted?'mapping':'different'):
   joinedHits!==wanted?'spacing':unbroken!==wanted?'split-run':'exact';
  matches.push({term,wanted,unbroken,joinedHits,stripped,normalized,signal});
 }
 return matches;
}
