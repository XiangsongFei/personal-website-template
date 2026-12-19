-- This is a fragment, not executable migration SQL. Insert once before ELSE
-- in the exact deployed definition, preserving all other cases and checks.
   WHEN 'private_text_history' THEN RETURN cv_product_api.private_text_history(
     (args->>'target')::uuid,args->>'section',args->>'operation',
     (args->>'source_revision')::bigint,(args->>'basis')::bigint,(args->>'request_id')::uuid);
