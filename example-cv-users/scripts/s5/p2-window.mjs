// P2 is a single successor, never an extension. Generate from the reviewed
// predecessors, fail closed if either input changes. No connection or secrets.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const input=(name,pin)=>{
  const source=readFileSync(new URL('../../supabase/candidates/s5-managed/'+name,import.meta.url),'utf8');
  if(createHash('sha256').update(source).digest('hex')!==pin)throw Error('Review updated predecessor '+name);
  return source;
};
const once=(source,before,after)=>{
  if(source.split(before).length!==2)throw Error('Unexpected SQL shape');
  return source.replace(before,()=>after);
};
export function p2Binding(){
  let sql=input('08-bind.sql','53c328e4e2685dbd1e24829a17d977ac260e81135dfe2efe8775bebd376ab659');
  sql=once(sql,'isolated-managed-binding','isolated-p2-binding');
  sql=once(sql,'AND opened_at IS NULL AND closes_at IS NULL FOR UPDATE',
    'AND opened_at IS NOT NULL AND closes_at IS NULL FOR UPDATE');
  sql=once(sql,'OR EXISTS(SELECT FROM cv_s5_gate.pilot)',`OR NOT EXISTS(
       SELECT FROM cv_s5_gate.p2_checkpoint h CROSS JOIN cv_s5_gate.pilot p CROSS JOIN cv_product_private.s5_runtime w
       WHERE h.singleton AND p.singleton AND w.singleton AND NOT p.enabled AND NOT w.enabled
         AND p IS NOT DISTINCT FROM h.previous_pair AND w IS NOT DISTINCT FROM h.previous_window
         AND a NOT IN(p.uid_a,p.uid_b) AND b NOT IN(p.uid_a,p.uid_b)
         AND h.archived_at<=clock_timestamp()
         AND (SELECT count(*) FROM auth.users WHERE id IN(p.uid_a,p.uid_b) AND banned_until>cutoff)=2)
    OR EXISTS(SELECT FROM auth.sessions)`);
  sql=once(sql,"AND created_at BETWEEN cutoff-interval '12 hours' AND clock_timestamp()",
   `AND created_at BETWEEN greatest(cutoff-interval '60 minutes',
        (SELECT archived_at FROM cv_s5_gate.p2_checkpoint WHERE singleton)) AND clock_timestamp()`);
  sql=once(sql,"started+interval '80 minutes'>cutoff OR cutoff>started+interval '12 hours'",
    "cutoff<=started OR cutoff>started+interval '60 minutes'");
  return once(sql,`INSERT INTO cv_s5_gate.pilot(singleton,uid_a,uid_b,starts_at,ends_at,enabled)
   VALUES(true,a,b,started,started+interval '80 minutes',true);`,`UPDATE cv_s5_gate.pilot p SET uid_a=a,uid_b=b,starts_at=started,ends_at=cutoff,enabled=true
   FROM cv_s5_gate.p2_checkpoint h WHERE p.singleton AND NOT p.enabled AND p IS NOT DISTINCT FROM h.previous_pair;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;`);
}
export function p2Window(){
  let sql=input('04-window.sql','6cb1586c86a3ab3aa897999086344b548779b4e2946ff8d789fd738ebf5127ca');
  sql=once(sql,'isolated-managed-window','isolated-p2-window');
  sql=once(sql,'NOT BETWEEN 1 AND 90','NOT BETWEEN 1 AND 60');
  sql=once(sql,"cutoff>start_at+interval '12 hours'","cutoff>start_at+interval '60 minutes'");
  sql=once(sql,'IF local_fixture IS NOT TRUE THEN\n   IF current_database()',`IF local_fixture IS TRUE THEN RAISE insufficient_privilege; END IF;
 IF local_fixture IS NOT TRUE THEN
   IF current_database()`);
  sql=once(sql,'AND opened_at IS NULL FOR UPDATE)',`AND opened_at IS NOT NULL FOR UPDATE)
    OR NOT EXISTS(SELECT FROM cv_s5_gate.p2_checkpoint h CROSS JOIN cv_product_private.s5_runtime w
        WHERE h.singleton AND w.singleton AND w IS NOT DISTINCT FROM h.previous_window
        AND user_a NOT IN((h.previous_pair).uid_a,(h.previous_pair).uid_b)
        AND user_b NOT IN((h.previous_pair).uid_a,(h.previous_pair).uid_b)
        AND target_a NOT IN(w.site_a,w.site_b) AND target_b NOT IN(w.site_a,w.site_b))`);
  sql=once(sql,'AND p.starts_at<=start_at','AND p.ends_at=cutoff AND p.starts_at<=start_at');
  return once(sql,'WHERE singleton AND NOT enabled AND opened_at IS NULL AND closes_at IS NULL;',
    `WHERE singleton AND NOT enabled AND closes_at IS NULL AND opened_at=(
      SELECT (h.previous_window).opened_at FROM cv_s5_gate.p2_checkpoint h WHERE h.singleton);`);
}
