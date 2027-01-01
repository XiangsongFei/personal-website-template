// Render SQL only. No connection. Preserve existing installation guards, pre/post
// checks and version pins. Do not leave a committed router without the projection.
import {fileURLToPath} from 'node:url'
import {reviewerSQL} from '../trial/eligibility.mjs'
import {contactRelease} from './release.mjs'
import {memberAccess} from '../recruitment/member-access.mjs'

function unit(text){
 const sql=text.trim()
 const open=sql.indexOf('\nBEGIN;')
 if(open<0||!sql.endsWith('\nCOMMIT;')||!sql.slice(0,open).split('\n').every(l=>l.startsWith('--')))throw Error('UNEXPECTED_TRANSACTION')
 const body=sql.slice(open+7,-8)
 if(/^(?:BEGIN|COMMIT|ROLLBACK);/m.test(body))throw Error('NESTED_TRANSACTION')
 return body
}
export function withProjection(feature='contact',variant='original',direction='check'){
 if(!['contact','members'].includes(feature)||!['original','members'].includes(variant)||
    feature==='members'&&variant!=='original'||!['check','up','down'].includes(direction))throw Error('UNSUPPORTED_CONFIGURATION')
 const next=feature==='members'?'members':variant+'-contact'
 if(direction==='check')return reviewerSQL(variant)+'\n'+reviewerSQL(next)
 const up=direction==='up'
 // Lock in the contact installer's order, before the review transition.
 const step=feature==='members'?unit(memberAccess(up?'apply':'revert')):contactRelease(direction,variant)
 if(/^(?:BEGIN|COMMIT|ROLLBACK);/m.test(step))throw Error('UNEXPECTED_BOUNDARY')
 return `BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(237,1);
SELECT pg_advisory_xact_lock(3303,5);
DO $authorize$
BEGIN
 IF current_setting('ecv.review_composition',true) IS DISTINCT FROM 'rehearsal-${feature}-${variant}-${direction}'
 THEN RAISE EXCEPTION 'APPROVAL_REQUIRED'; END IF;
END $authorize$;
SET LOCAL ecv.sim_reviewer='simulation-review-v1-down';
${unit(reviewerSQL(up?variant:next,'down'))}
${step}
SET LOCAL ecv.sim_reviewer='simulation-review-v1-up';
${unit(reviewerSQL(up?next:variant,'up'))}
COMMIT;`
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [feature,variant,direction,...other]=process.argv.slice(2)
 if(other.length)throw Error('UNEXPECTED_ARGUMENT')
 console.log(withProjection(feature,variant,direction))
}
