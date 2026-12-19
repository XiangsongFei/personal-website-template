// Offline review only. Does not connect, activate History, install AI or issue grants.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {renderAdminAi} from './render-admin-ai.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
const predecessor='336f99ebc86d0d6264dd383fca7c1f4511f1e15ca5ff7f61019d01aa09967aa0';
const anchor='   ELSE RAISE insufficient_privilege;';
const header="CREATE OR REPLACE FUNCTION cv_product_gate.dispatch(payload text, proof text)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$";
const footer='$function$\n';
function pin(before){
  if(sha(before)!==predecessor||!before.startsWith(header)||!before.endsWith(footer)||
     before.split(anchor).length!==2||!before.includes("WHEN 'owner_ai_admission'")||
     before.includes("WHEN 'private_text_history'"))throw Error('ALPHA05_DISPATCH_BASELINE_MISMATCH');
}
export function alignedAlpha05Dispatch(before){
  pin(before);
  const fragment=readFileSync(new URL('../../supabase/candidates/admin-history/dispatch-case.sql',import.meta.url),'utf8')
    .split('\n').filter(line=>!line.startsWith('--')).join('\n').trimEnd();
  if(!fragment.startsWith("   WHEN 'private_text_history' THEN RETURN cv_product_api.private_text_history(")||
     fragment.split('WHEN ').length!==2||fragment.includes('$function$'))throw Error('ALPHA05_HISTORY_CASE_INVALID');
  const insertion=fragment+'\n';
  const after=before.replace(anchor,()=>insertion+anchor);
  const rollback=after.replace(insertion,'');
  if(rollback!==before)throw Error('ALPHA05_NON_REVERSIBLE');
  return {before,after,rollback,beforeSha256:sha(before),afterSha256:sha(after)};
}
export function renderAlpha05DispatchReview(options){
  const source=renderAdminAi(options).sql.split('$dispatch$')[1];
  if(!source)throw Error('ALPHA05_MISSING_SOURCE');
  // Only the signed definition is read; never run initial meter SQL on upgraded databases.
  return alignedAlpha05Dispatch(header+source+footer);
}
