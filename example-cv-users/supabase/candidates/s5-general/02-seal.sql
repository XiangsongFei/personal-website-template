RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
CREATE TRIGGER review_budget BEFORE INSERT ON cv_product_private.s5_reviews
 FOR EACH ROW EXECUTE FUNCTION cv_product_private.s5_write_budget();
CREATE TRIGGER style_budget BEFORE INSERT ON cv_product_private.s5_appearances
 FOR EACH ROW EXECUTE FUNCTION cv_product_private.s5_write_budget();
REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
DO $finish$
BEGIN
 IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND NOT private_enabled AND NOT publish_enabled AND NOT visitor_enabled)
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('ecv_product_writer','ecv_product_request')
        AND (pg_has_role(current_user,oid,'SET') OR pg_has_role(current_user,oid,'USAGE')))
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR has_table_privilege('ecv_product_writer','cv_product_private.s5_events','INSERT')
    OR has_any_column_privilege('ecv_product_writer','cv_product_private.s5_addresses','INSERT,UPDATE')
    OR has_function_privilege('anon','public.ecv_s5_owner_v1(text,text)','EXECUTE')
    OR (SELECT count(*) FROM pg_class WHERE relnamespace='cv_product_private'::regnamespace AND relkind='r'
       AND relname IN ('s5_policy','s5_domains','s5_suspended') AND relrowsecurity AND relforcerowsecurity)<>3
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','ecv_product_api','ecv_product_request']) u(name)
       CROSS JOIN pg_class c WHERE c.relnamespace='cv_product_private'::regnamespace AND c.relkind='r'
       AND c.relname IN ('s5_policy','s5_domains','s5_suspended')
       AND (has_any_column_privilege(u.name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
         OR has_table_privilege(u.name,c.oid,'DELETE,TRUNCATE,TRIGGER')))
 THEN RAISE insufficient_privilege; END IF;
END $finish$;
COMMIT;
