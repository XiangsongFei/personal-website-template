-- Offline source fragment: integrate under ce88's managed signed dispatcher.
-- No installation, grants, table creation, activation or production target.
-- Define as ecv_product_writer (same owner as V41 text RPCs).
CREATE FUNCTION cv_product_api.private_text_history(target uuid,k text,op text,
    source_rev bigint,basis bigint,request_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 u uuid:=cv_product_private.actor(); current_rev bigint; v jsonb; items jsonb; receipt jsonb;
BEGIN
 IF k IS NULL OR k NOT IN ('introduction','profile','contact','links','site-text',
    'education','experience','projects','skills','awards') OR target IS NULL
 THEN RAISE invalid_parameter_value; END IF;
 IF NOT EXISTS(SELECT FROM cv_product_private.workspaces WHERE owner_id=u AND site_id=target)
 THEN RAISE insufficient_privilege; END IF;
 IF op='list' AND (source_rev IS NULL OR source_rev BETWEEN 1 AND 9007199254740991)
     AND basis IS NULL AND request_id IS NULL THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('revision',rev,'savedAt',saved_at) ORDER BY rev DESC),'[]'::jsonb)
   INTO items FROM (SELECT rev,saved_at FROM cv_product_private.revisions
     WHERE owner_id=u AND site_id=target AND section=k AND (source_rev IS NULL OR rev<source_rev)
     ORDER BY rev DESC LIMIT 21) p;
   IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
   RETURN jsonb_build_object('siteId',target,'section',k,'items',CASE WHEN jsonb_array_length(items)>20
     THEN items-20 ELSE items END,'next',CASE WHEN jsonb_array_length(items)>20
     THEN items->19->'revision' END);
 END IF;
 IF source_rev IS NULL OR source_rev NOT BETWEEN 1 AND 9007199254740991
 THEN RAISE invalid_parameter_value; END IF;
 SELECT content INTO v FROM cv_product_private.revisions
 WHERE owner_id=u AND site_id=target AND section=k AND rev=source_rev;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT404'; END IF;

 IF op='detail' AND basis IS NULL AND request_id IS NULL THEN
   IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
   RETURN jsonb_build_object('siteId',target,'section',k,'revision',source_rev,'content',v);
 ELSIF op='compare' AND basis IS NULL AND request_id IS NULL THEN
   -- Single statement produces one coherent current revision/content pair.
   SELECT rev,content INTO current_rev,items FROM cv_product_private.revisions
   WHERE owner_id=u AND site_id=target AND section=k ORDER BY rev DESC LIMIT 1;
   IF u IS DISTINCT FROM cv_product_private.actor() THEN RAISE insufficient_privilege; END IF;
   RETURN jsonb_build_object('siteId',target,'section',k,'revision',source_rev,'content',v,
      'currentRevision',current_rev,'currentContent',items);
 ELSIF op='restore' AND basis IS NOT NULL AND source_rev<basis AND basis<9007199254740991
      AND request_id IS NOT NULL THEN
   -- Existing save serializes with concurrent V41 saves, rechecks the actor,
   -- validates record ownership, and either appends or replays its receipt.
   -- Server selects immutable content; browser cannot send replacement data.
   -- Canonical operation binds the selected revision without duplicating its content.
   receipt:=cv_product_private.save(target,k,request_id,basis,v,jsonb_build_object(
      'operation','restore_private_text_v1','siteId',target,'section',k,
      'sourceRevision',source_rev,'expectedRevision',basis,'requestId',request_id)::text);
   current_rev:=CASE WHEN k='introduction' THEN (receipt->>'draft_revision')::bigint
     ELSE (receipt->'snapshot'->>'revision')::bigint END;
   IF current_rev IS NULL OR current_rev NOT IN (basis,basis+1) THEN RAISE SQLSTATE 'PT503'; END IF;
   RETURN jsonb_build_object('siteId',target,'section',k,'state',
      CASE WHEN current_rev=basis THEN 'unchanged' ELSE 'restored' END,
      'requestId',request_id,'sourceRevision',source_rev,'revision',current_rev);
 END IF;
 RAISE invalid_parameter_value;
END
$fn$;
