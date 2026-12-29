// Local disposable S5 predecessor only. Capture action at the same insert
// that creates a revision. Neither equal content nor timestamps imply restore.
import assert from 'node:assert/strict';
export function withActivitySave(sql){
  const insert='INSERT INTO cv_product_private.revisions(owner_id,site_id,section,rev,content,actor_sid)';
  const values='VALUES(u,target,k,v,data,s);';
  assert.equal(sql.split(insert).length,2);
  assert.equal(sql.split(values).length,2);
  return sql.replace(insert,insert.slice(0,-1)+',fixture_action,fixture_source)')
    .replace(values,`VALUES(u,target,k,v,data,s,
      CASE WHEN canonical::jsonb->>'operation'='restore_private_text_v1' THEN 'restore' ELSE 'save' END,
      CASE WHEN canonical::jsonb->>'operation'='restore_private_text_v1'
        THEN (canonical::jsonb->>'sourceRevision')::bigint END);`);
}

export function withActivityList(sql){
  const marker=" IF op='list' AND";
  assert.equal(sql.split(marker).length,2);
  return sql.replace(marker,` IF op IN ('list_activity','list_saves','list_restores')
     AND (source_rev IS NULL OR source_rev BETWEEN 1 AND 9007199254740991)
     AND basis IS NULL AND request_id IS NULL THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('revision',rev,'savedAt',saved_at,
     'action',coalesce(fixture_action,'unknown'),'sourceRevision',fixture_source) ORDER BY rev DESC),'[]'::jsonb)
   INTO items FROM (SELECT rev,saved_at,fixture_action,fixture_source FROM cv_product_private.revisions
     WHERE owner_id=u AND site_id=target AND section=k AND (source_rev IS NULL OR rev<source_rev)
       AND (op='list_activity' OR (op='list_saves' AND fixture_action='save')
            OR (op='list_restores' AND fixture_action='restore'))
     ORDER BY rev DESC LIMIT 21) p;
   IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
   RETURN jsonb_build_object('siteId',target,'section',k,'items',CASE WHEN jsonb_array_length(items)>20
     THEN items-20 ELSE items END,'next',CASE WHEN jsonb_array_length(items)>20
     THEN items->19->'revision' END);
 END IF;
`+marker);
}
