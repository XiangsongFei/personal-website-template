-- Record a live catalog delta around closed installation, stop and release.
-- $1 is the independently approved observer role. No dynamic SQL or grants.
WITH names AS (
 SELECT unnest(ARRAY['postgres','goal_c_r3_probe_api','goal_c_r3_probe_request',
   'goal_c_r3_probe_verifier','goal_c_r3_probe_registrar','ecv_staging_setup_writer',
   'ecv_staging_setup_stop','ecv_s3_owner','ecv_s3_authz_reader',
   'ecv_s3_grant_writer','ecv_s3_command_writer',$1::text]) AS role_name
), resources AS (
 SELECT to_regprocedure('goal_c_r3_api.staging_workspace_setup(text,jsonb)') AS rpc,
        to_regclass('site_private.staging_setup_runtime') AS gate,
        to_regclass('site_private.staging_setup_receipts') AS receipts
)
SELECT n.role_name,r.oid IS NOT NULL AS present,r.rolcanlogin,r.rolinherit,
       r.rolsuper,r.rolbypassrls,r.rolconnlimit,
       (SELECT jsonb_agg(jsonb_build_array(a.rolname,m.admin_option,m.inherit_option,m.set_option,g.rolname)
               ORDER BY a.rolname,g.rolname)
        FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid JOIN pg_roles g ON g.oid=m.grantor
        WHERE m.member=r.oid) AS memberships,
       rpc IS NOT NULL AS rpc_present,
       (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=rpc) AS rpc_owner,
       has_function_privilege(r.oid,rpc::oid,'EXECUTE') AS can_execute,
       has_column_privilege(r.oid,gate::oid,'enabled','UPDATE') AS gate_update,
       (SELECT jsonb_object_agg(a.attname,jsonb_build_object(
          'read',has_column_privilege(r.oid,receipts::oid,a.attnum,'SELECT'),
          'insert',has_column_privilege(r.oid,receipts::oid,a.attnum,'INSERT'),
          'update',has_column_privilege(r.oid,receipts::oid,a.attnum,'UPDATE')))
        FROM pg_attribute a WHERE a.attrelid=receipts AND a.attnum>0 AND NOT a.attisdropped) AS receipt_columns,
       (SELECT count(*)::int FROM pg_stat_activity WHERE usesysid=r.oid AND datname=current_database()) AS connections
FROM names n CROSS JOIN resources LEFT JOIN pg_roles r ON r.rolname=n.role_name
ORDER BY n.role_name;
