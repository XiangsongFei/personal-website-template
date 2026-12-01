SET LOCAL search_path = pg_catalog;

WITH identity AS MATERIALIZED (
  SELECT jsonb_build_object(
    'database', current_database(), 'run', current_setting('j1a.run'),
    'socket', current_setting('unix_socket_directories'),
    'identity', encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system()) || '/' ||
      (SELECT oid::text FROM pg_database WHERE datname=current_database()), 'UTF8')), 'hex'),
    'readOnly', current_setting('transaction_read_only') = 'on',
    'local', inet_server_addr() IS NULL AND current_setting('listen_addresses') = '',
    'actor', session_user, 'role', current_user, 'exclusive', NOT EXISTS(
      SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid())) AS witness
), database_row AS (
  SELECT d.* FROM pg_database d, identity WHERE d.datname=current_database() AND witness=@TARGET@
), schemas AS MATERIALIZED (
  SELECT n.* FROM pg_namespace n, database_row
  WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname !~ '^pg_(temp|toast_temp)_[0-9]+$'
), roles AS MATERIALIZED (
  SELECT r.oid,r.rolname,r.rolsuper,r.rolinherit,r.rolcreaterole,r.rolcreatedb,r.rolcanlogin,r.rolreplication,
    r.rolconnlimit,r.rolvaliduntil,r.rolbypassrls FROM pg_roles r, database_row
), relations AS MATERIALIZED (
  SELECT c.*, n.nspname, jsonb_build_array(n.nspname,c.relname) AS stable_key
  FROM pg_class c JOIN schemas n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p','v','m','f','S','c','i','I')
), columns AS MATERIALIZED (
  SELECT a.*, r.stable_key || to_jsonb(a.attname) AS stable_key,
    row_number() OVER (PARTITION BY r.oid ORDER BY a.attnum) AS ordinal
  FROM pg_attribute a JOIN relations r ON r.oid=a.attrelid
  WHERE a.attnum>0 AND NOT a.attisdropped AND r.relkind NOT IN ('i','I','S')
), routines AS MATERIALIZED (
  SELECT p.*, jsonb_build_array(n.nspname,p.proname,oidvectortypes(p.proargtypes)) AS stable_key
  FROM pg_proc p JOIN schemas n ON n.oid=p.pronamespace
), types AS MATERIALIZED (
  SELECT t.*,jsonb_build_array(n.nspname,t.typname) AS stable_key FROM pg_type t JOIN schemas n ON n.oid=t.typnamespace
), constraints AS MATERIALIZED (
  SELECT c.*,jsonb_build_array(n.nspname) || CASE WHEN r.oid IS NOT NULL THEN jsonb_build_array('relation',r.relname,c.conname)
    WHEN t.oid IS NOT NULL THEN jsonb_build_array('domain',t.typname,c.conname) ELSE jsonb_build_array('schema',c.conname) END AS stable_key
  FROM pg_constraint c JOIN schemas n ON n.oid=c.connamespace
  LEFT JOIN relations r ON r.oid=c.conrelid LEFT JOIN types t ON t.oid=c.contypid
), defaults AS MATERIALIZED (
  SELECT d.*,jsonb_build_array(pg_get_userbyid(d.defaclrole),n.nspname,d.defaclobjtype) AS stable_key
  FROM pg_default_acl d LEFT JOIN schemas n ON n.oid=d.defaclnamespace, database_row
  WHERE d.defaclnamespace=0 OR n.oid IS NOT NULL
), policies AS MATERIALIZED (
  SELECT p.*, r.stable_key || to_jsonb(p.polname) AS stable_key FROM pg_policy p JOIN relations r ON r.oid=p.polrelid
), triggers AS MATERIALIZED (
  SELECT t.*, r.stable_key || to_jsonb(t.tgname) AS stable_key
  FROM pg_trigger t JOIN relations r ON r.oid=t.tgrelid
), rules AS MATERIALIZED (
  SELECT w.*, r.stable_key || to_jsonb(w.rulename) AS stable_key FROM pg_rewrite w JOIN relations r ON r.oid=w.ev_class
), event_triggers AS MATERIALIZED (
  SELECT e.* FROM pg_event_trigger e, database_row
), publications AS MATERIALIZED (
  SELECT p.* FROM pg_publication p, database_row
), publication_tables AS MATERIALIZED (
  SELECT m.*, p.pubname, n.nspname, c.relname FROM pg_publication_rel m
  JOIN publications p ON p.oid=m.prpubid JOIN pg_class c ON c.oid=m.prrelid JOIN pg_namespace n ON n.oid=c.relnamespace
), publication_schemas AS MATERIALIZED (
  SELECT m.*, p.pubname, n.nspname FROM pg_publication_namespace m
  JOIN publications p ON p.oid=m.pnpubid JOIN pg_namespace n ON n.oid=m.pnnspid
), parameter_grants AS MATERIALIZED (
  SELECT p.parname,p.paracl FROM pg_parameter_acl p, database_row
), tablespaces AS MATERIALIZED (
  SELECT t.spcname,t.oid,t.spcowner,t.spcacl,t.spcoptions FROM pg_tablespace t, database_row
), addresses(classid,objid,objsubid) AS (
  SELECT 'pg_namespace'::regclass, oid, 0 FROM schemas UNION ALL
  SELECT 'pg_class'::regclass, oid, 0 FROM relations UNION ALL
  SELECT 'pg_class'::regclass, attrelid, attnum::int FROM columns UNION ALL
  SELECT 'pg_proc'::regclass, oid, 0 FROM routines UNION ALL
  SELECT 'pg_type'::regclass, oid, 0 FROM types UNION ALL
  SELECT 'pg_constraint'::regclass, oid, 0 FROM constraints UNION ALL
  SELECT 'pg_trigger'::regclass, oid, 0 FROM triggers WHERE NOT tgisinternal OR tgconstraint=0 UNION ALL
  SELECT 'pg_policy'::regclass, oid, 0 FROM policies UNION ALL
  SELECT 'pg_rewrite'::regclass, oid, 0 FROM rules UNION ALL
  SELECT 'pg_event_trigger'::regclass, oid, 0 FROM event_triggers UNION ALL
  SELECT 'pg_publication'::regclass, oid, 0 FROM publications UNION ALL
  SELECT 'pg_publication_rel'::regclass, oid, 0 FROM publication_tables UNION ALL
  SELECT 'pg_publication_namespace'::regclass, oid, 0 FROM publication_schemas UNION ALL
  SELECT 'pg_default_acl'::regclass, oid, 0 FROM defaults UNION ALL
  SELECT 'pg_attrdef'::regclass, d.oid, 0 FROM pg_attrdef d JOIN columns c ON (d.adrelid,d.adnum)=(c.attrelid,c.attnum)
), acl_base(kind,stable_key,acl) AS (
  SELECT 'database', '[]'::jsonb,coalesce(datacl,acldefault('d',datdba)) FROM database_row UNION ALL
  SELECT 'schema',jsonb_build_array(nspname),coalesce(nspacl,acldefault('n',nspowner)) FROM schemas UNION ALL
  SELECT 'relation',stable_key,
    CASE WHEN relkind='S' THEN coalesce(relacl,acldefault('s',relowner))
      WHEN relkind IN ('r','p','v','m','f') THEN coalesce(relacl,acldefault('r',relowner)) ELSE relacl END FROM relations UNION ALL
  SELECT 'column',stable_key,attacl FROM columns UNION ALL
  SELECT 'routine',stable_key,coalesce(proacl,acldefault('f',proowner)) FROM routines UNION ALL
  SELECT 'type',stable_key,coalesce(typacl,acldefault('T',typowner)) FROM types UNION ALL
  SELECT 'default',stable_key,defaclacl FROM defaults UNION ALL
  SELECT 'parameter',jsonb_build_array(parname),paracl FROM parameter_grants UNION ALL
  SELECT 'tablespace',jsonb_build_array(spcname),coalesce(spcacl,acldefault('t',spcowner)) FROM tablespaces
), acl_rows AS (
  SELECT kind,stable_key,
    coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(a.grantor),
      CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable)
      ORDER BY pg_get_userbyid(a.grantor) COLLATE "C", a.grantee=0, pg_get_userbyid(a.grantee) COLLATE "C",
      a.privilege_type COLLATE "C",a.is_grantable) FILTER (WHERE a.grantor IS NOT NULL),'[]'::jsonb) AS grants
  FROM acl_base b LEFT JOIN LATERAL aclexplode(b.acl) a ON true GROUP BY kind,stable_key
), effective_inputs(kind,stable_key,role,privilege,held) AS (
  SELECT 'schema',jsonb_build_array(n.nspname),r.rolname,p,has_schema_privilege(r.oid,n.oid,p)
    FROM schemas n CROSS JOIN roles r CROSS JOIN unnest(ARRAY['USAGE','CREATE','USAGE WITH GRANT OPTION','CREATE WITH GRANT OPTION']) p
  UNION ALL SELECT 'relation',c.stable_key,r.rolname,p,has_table_privilege(r.oid,c.oid,p)
    FROM (SELECT * FROM relations WHERE relkind IN ('r','p','v','m','f')) c CROSS JOIN roles r
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN',
      'SELECT WITH GRANT OPTION','INSERT WITH GRANT OPTION','UPDATE WITH GRANT OPTION','DELETE WITH GRANT OPTION',
      'TRUNCATE WITH GRANT OPTION','REFERENCES WITH GRANT OPTION','TRIGGER WITH GRANT OPTION','MAINTAIN WITH GRANT OPTION']) p
  UNION ALL SELECT 'column',c.stable_key,r.rolname,p,has_column_privilege(r.oid,c.attrelid,c.attnum,p)
    FROM (SELECT c.* FROM columns c JOIN relations z ON z.oid=c.attrelid WHERE z.relkind IN ('r','p','v','m','f')) c CROSS JOIN roles r
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES','SELECT WITH GRANT OPTION','INSERT WITH GRANT OPTION',
      'UPDATE WITH GRANT OPTION','REFERENCES WITH GRANT OPTION']) p
  UNION ALL SELECT 'sequence',c.stable_key,r.rolname,p,has_sequence_privilege(r.oid,c.oid,p)
    FROM (SELECT * FROM relations WHERE relkind='S') c CROSS JOIN roles r
    CROSS JOIN unnest(ARRAY['SELECT','UPDATE','USAGE','SELECT WITH GRANT OPTION','UPDATE WITH GRANT OPTION','USAGE WITH GRANT OPTION']) p
  UNION ALL SELECT 'routine',c.stable_key,r.rolname,p,has_function_privilege(r.oid,c.oid,p)
    FROM routines c CROSS JOIN roles r CROSS JOIN unnest(ARRAY['EXECUTE','EXECUTE WITH GRANT OPTION']) p
  UNION ALL SELECT 'type',c.stable_key,r.rolname,p,has_type_privilege(r.oid,c.oid,p)
    FROM types c CROSS JOIN roles r CROSS JOIN unnest(ARRAY['USAGE','USAGE WITH GRANT OPTION']) p
  UNION ALL SELECT 'database','[]'::jsonb,r.rolname,p,has_database_privilege(r.oid,d.oid,p)
    FROM database_row d CROSS JOIN roles r CROSS JOIN unnest(ARRAY['CONNECT','CREATE','TEMPORARY','CONNECT WITH GRANT OPTION',
      'CREATE WITH GRANT OPTION','TEMPORARY WITH GRANT OPTION']) p
  UNION ALL SELECT 'parameter',jsonb_build_array(c.parname),r.rolname,p,has_parameter_privilege(r.oid,c.parname,p)
    FROM parameter_grants c CROSS JOIN roles r CROSS JOIN unnest(ARRAY['SET','ALTER SYSTEM',
      'SET WITH GRANT OPTION','ALTER SYSTEM WITH GRANT OPTION']) p
  UNION ALL SELECT 'tablespace',jsonb_build_array(c.spcname),r.rolname,p,has_tablespace_privilege(r.oid,c.oid,p)
    FROM tablespaces c CROSS JOIN roles r CROSS JOIN unnest(ARRAY['CREATE','CREATE WITH GRANT OPTION']) p
  UNION ALL SELECT 'role',jsonb_build_array(n.rolname),r.rolname,p,pg_has_role(r.oid,n.oid,p)
    FROM roles n CROSS JOIN roles r CROSS JOIN unnest(ARRAY['MEMBER','USAGE','SET','MEMBER WITH ADMIN OPTION']) p
), effective_roles AS (
  SELECT kind,stable_key,role,jsonb_agg(privilege ORDER BY privilege COLLATE "C") AS privileges
    FROM effective_inputs WHERE held GROUP BY kind,stable_key,role
), rows(kind,key,value) AS (
  SELECT 'database','[]'::jsonb,jsonb_build_object('owner',pg_get_userbyid(datdba),'allowConnections',datallowconn,
    'limit',datconnlimit,'encoding',pg_encoding_to_char(encoding),'collation',datcollate,'ctype',datctype,
    'localeProvider',datlocprovider,'locale',datlocale) FROM database_row
  UNION ALL SELECT 'authorityGuard','[]'::jsonb,jsonb_build_object(
    'subscriptions',(SELECT count(*) FROM pg_subscription), 'replicationSlots',(SELECT count(*) FROM pg_replication_slots),
    'foreignWrappers',(SELECT count(*) FROM pg_foreign_data_wrapper), 'foreignServers',(SELECT count(*) FROM pg_foreign_server),
    'userMappings',(SELECT count(*) FROM pg_user_mapping), 'foreignTables',(SELECT count(*) FROM pg_foreign_table))
    FROM database_row
  UNION ALL SELECT 'tablespace',jsonb_build_array(spcname),jsonb_build_object(
    'owner',pg_get_userbyid(spcowner),'options',(SELECT jsonb_agg(o ORDER BY o COLLATE "C") FROM unnest(spcoptions) o)) FROM tablespaces
  UNION ALL SELECT 'eventTrigger',jsonb_build_array(evtname),jsonb_build_object('owner',pg_get_userbyid(evtowner),
    'event',evtevent,'enabled',evtenabled,'function',evtfoid::regprocedure::text,
    'tags',(SELECT jsonb_agg(tag ORDER BY tag COLLATE "C") FROM unnest(evttags) tag)) FROM event_triggers
  UNION ALL SELECT 'publication',jsonb_build_array(pubname),jsonb_build_object('owner',pg_get_userbyid(pubowner),
    'allTables',puballtables,'insert',pubinsert,'update',pubupdate,'delete',pubdelete,'truncate',pubtruncate,'viaRoot',pubviaroot) FROM publications
  UNION ALL SELECT 'publicationTable',jsonb_build_array(pubname,nspname,relname),jsonb_build_object(
    'columns',(SELECT jsonb_agg(a.attname ORDER BY col.position)
      FROM unnest(p.prattrs) WITH ORDINALITY col(attnum,position) JOIN pg_attribute a ON a.attrelid=p.prrelid AND a.attnum=col.attnum),
    'filterSha',encode(sha256(convert_to(pg_get_expr(prqual,prrelid,true),'UTF8')),'hex')) FROM publication_tables p
  UNION ALL SELECT 'publicationSchema',jsonb_build_array(pubname,nspname),'true'::jsonb FROM publication_schemas
  UNION ALL SELECT 'schema',jsonb_build_array(nspname),to_jsonb(pg_get_userbyid(nspowner)) FROM schemas
  UNION ALL SELECT 'role',jsonb_build_array(rolname),to_jsonb(r)-'oid'-'rolname' FROM roles r
  UNION ALL SELECT 'membership',jsonb_build_array(granted.rolname,member.rolname,grantor.rolname),
    jsonb_build_array(m.admin_option,m.inherit_option,m.set_option)
    FROM pg_auth_members m JOIN roles granted ON granted.oid=m.roleid
    JOIN roles member ON member.oid=m.member JOIN roles grantor ON grantor.oid=m.grantor
  UNION ALL SELECT 'roleSetting',jsonb_build_array(CASE WHEN setdatabase=0 THEN 'cluster' ELSE 'current' END,
    CASE WHEN setrole=0 THEN NULL ELSE pg_get_userbyid(setrole) END),
    (SELECT jsonb_agg(encode(sha256(convert_to(s,'UTF8')),'hex') ORDER BY s COLLATE "C") FROM unnest(setconfig) s)
    FROM pg_db_role_setting cfg, database_row WHERE cfg.setdatabase IN (0,database_row.oid)
  UNION ALL SELECT 'relation',stable_key,jsonb_build_object('kind',relkind,'owner',pg_get_userbyid(relowner),'persistence',relpersistence,
    'rls',relrowsecurity,'forceRls',relforcerowsecurity,'partition',relispartition,'replicaIdentity',relreplident,
    'rowType',CASE WHEN reloftype<>0 THEN format_type(reloftype,NULL) END,
    'accessMethod',(SELECT amname FROM pg_am WHERE oid=relam),
    'tablespace',(SELECT spcname FROM pg_tablespace WHERE oid=reltablespace),
    'partitionKey',CASE WHEN relkind='p' THEN pg_get_partkeydef(oid) END,
    'partitionBound',CASE WHEN relispartition THEN encode(sha256(convert_to(pg_get_expr(relpartbound,oid),'UTF8')),'hex') END,
    'viewSha',CASE WHEN relkind IN ('v','m') THEN encode(sha256(convert_to(pg_get_viewdef(oid,false),'UTF8')),'hex') END,
    'optionsSha',(SELECT encode(sha256(convert_to(string_agg(o,E'\n' ORDER BY o COLLATE "C"),'UTF8')),'hex') FROM unnest(reloptions) o))
    FROM relations
  UNION ALL SELECT 'inheritance',c.stable_key || p.stable_key,to_jsonb(i.inhseqno) FROM pg_inherits i
    JOIN relations c ON c.oid=i.inhrelid JOIN relations p ON p.oid=i.inhparent
  UNION ALL SELECT 'column',a.stable_key,jsonb_build_object('ordinal',ordinal,'type',format_type(atttypid,atttypmod),
    'notNull',attnotnull,'identity',attidentity,'generated',attgenerated,'storage',attstorage,'compression',attcompression,
    'collation',CASE WHEN attcollation<>0 THEN attcollation::regcollation::text END,
    'defaultSha',encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid,false),'UTF8')),'hex'))
    FROM columns a LEFT JOIN pg_attrdef d ON (d.adrelid,d.adnum)=(a.attrelid,a.attnum)
  UNION ALL SELECT 'index',r.stable_key,jsonb_build_object('on',parent.stable_key,'unique',i.indisunique,'valid',i.indisvalid,
    'ready',i.indisready,'live',i.indislive,'primary',i.indisprimary,'exclusion',i.indisexclusion,'immediate',i.indimmediate,
    'nullsNotDistinct',i.indnullsnotdistinct,'clustered',i.indisclustered,'replicaIdentity',i.indisreplident,
    'definitionSha',encode(sha256(convert_to(pg_get_indexdef(i.indexrelid,0,false),'UTF8')),'hex'))
    FROM pg_index i JOIN relations r ON r.oid=i.indexrelid JOIN relations parent ON parent.oid=i.indrelid
  UNION ALL SELECT 'constraint',stable_key,jsonb_build_object('type',contype,'validated',convalidated,'deferrable',condeferrable,
    'deferred',condeferred,'noInherit',connoinherit,'isLocal',conislocal,'inheritCount',coninhcount,
    'definitionSha',encode(sha256(convert_to(pg_get_constraintdef(oid,true),'UTF8')),'hex')) FROM constraints
  UNION ALL SELECT 'sequence',r.stable_key,jsonb_build_object('type',format_type(s.seqtypid,NULL),'start',s.seqstart::text,
    'min',s.seqmin::text,'max',s.seqmax::text,'increment',s.seqincrement::text,'cache',s.seqcache::text,'cycle',s.seqcycle)
    FROM pg_sequence s JOIN relations r ON r.oid=s.seqrelid
  UNION ALL SELECT 'routine',p.stable_key,jsonb_build_object('owner',pg_get_userbyid(proowner),'kind',prokind,'language',l.lanname,
    'result',pg_get_function_result(p.oid),'securityDefiner',prosecdef,'leakproof',proleakproof,'strict',proisstrict,
    'volatility',provolatile,'parallel',proparallel,'cost',procost,'rows',prorows,
    'definitionSha',CASE WHEN prokind<>'a' THEN encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') END,
    'aggregate',CASE WHEN prokind='a' THEN jsonb_build_array(ag.aggkind,ag.aggnumdirectargs,ag.aggtransfn::regprocedure::text,
      ag.aggfinalfn::regprocedure::text,ag.aggcombinefn::regprocedure::text,format_type(ag.aggtranstype,NULL),
      encode(sha256(convert_to(ag.agginitval,'UTF8')),'hex')) END)
    FROM routines p JOIN pg_language l ON l.oid=p.prolang LEFT JOIN pg_aggregate ag ON ag.aggfnoid=p.oid
  UNION ALL SELECT 'type',stable_key,jsonb_build_object('owner',pg_get_userbyid(typowner),'kind',typtype,'category',typcategory,
    'base',CASE WHEN typbasetype<>0 THEN format_type(typbasetype,typtypmod) END,'notNull',typnotnull,
    'collation',CASE WHEN typcollation<>0 THEN typcollation::regcollation::text END,
    'defaultSha',encode(sha256(convert_to(typdefault,'UTF8')),'hex'),
    'enum',(SELECT jsonb_agg(enumlabel ORDER BY enumsortorder) FROM pg_enum WHERE enumtypid=t.oid)) FROM types t
  UNION ALL SELECT 'policy',p.stable_key,jsonb_build_object('command',polcmd,'permissive',polpermissive,
    'roles',(SELECT jsonb_agg(name ORDER BY name COLLATE "C") FROM
      (SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role)::text END AS name FROM unnest(polroles) role) x),
    'usingSha',encode(sha256(convert_to(pg_get_expr(polqual,polrelid,true),'UTF8')),'hex'),
    'checkSha',encode(sha256(convert_to(pg_get_expr(polwithcheck,polrelid,true),'UTF8')),'hex')) FROM policies p
  UNION ALL SELECT 'trigger',stable_key,jsonb_build_object('enabled',tgenabled,'internal',tgisinternal,
    'definitionSha',encode(sha256(convert_to(pg_get_triggerdef(oid,false),'UTF8')),'hex'))
    FROM triggers WHERE NOT tgisinternal OR tgconstraint=0
  UNION ALL SELECT 'constraintTrigger',c.stable_key || r.stable_key || jsonb_build_array(t.tgfoid::regprocedure::text,t.tgtype),
    jsonb_agg(jsonb_build_array(t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgconstrrelid::regclass::text)
      ORDER BY t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgconstrrelid::regclass::text COLLATE "C")
    FROM triggers t JOIN constraints c ON c.oid=t.tgconstraint JOIN relations r ON r.oid=t.tgrelid
    WHERE t.tgisinternal GROUP BY c.stable_key,r.stable_key,t.tgfoid,t.tgtype
  UNION ALL SELECT 'rule',stable_key,jsonb_build_object('enabled',ev_enabled,
    'definitionSha',encode(sha256(convert_to(pg_get_ruledef(oid,false),'UTF8')),'hex')) FROM rules
  UNION ALL SELECT 'extension',jsonb_build_array(e.extname),jsonb_build_object('schema',n.nspname,
    'version',extversion,'owner',pg_get_userbyid(extowner)) FROM pg_extension e JOIN schemas n ON n.oid=e.extnamespace
  UNION ALL SELECT 'acl',jsonb_build_array(kind) || stable_key,grants FROM acl_rows
  UNION ALL SELECT 'effective',jsonb_build_array(kind) || stable_key,jsonb_object_agg(role,privileges)
    FROM effective_roles GROUP BY kind,stable_key
  UNION ALL SELECT DISTINCT 'dependency',jsonb_build_array(a.type,a.identity,b.type,b.identity,d.deptype),'true'::jsonb
    FROM addresses x JOIN pg_depend d USING (classid,objid,objsubid)
    CROSS JOIN LATERAL pg_identify_object(d.classid,d.objid,d.objsubid) a
    CROSS JOIN LATERAL pg_identify_object(d.refclassid,d.refobjid,d.refobjsubid) b
)
SELECT jsonb_build_object('witness',(SELECT witness FROM identity),
  'rows',coalesce((SELECT jsonb_agg(jsonb_build_array(kind,key,value) ORDER BY kind COLLATE "C",key::text COLLATE "C")
    FROM rows),'[]'::jsonb));

-- J2_SEQUENCE_STATE_SQL
-- Read sequence state without calling nextval or depending on libxml. The
-- generated SQL runs on the same pinned read-only connection and snapshot.
SELECT coalesce(
  'SELECT jsonb_agg(value) FROM (' ||
  string_agg(format(
    'SELECT jsonb_build_array(%L,jsonb_build_array(%L,%L),jsonb_build_object(%L,last_value::text,%L,is_called)) AS value FROM %I.%I',
    'sequenceState', n.nspname, c.relname, 'lastValue', 'isCalled', n.nspname, c.relname),
    ' UNION ALL ' ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C") || ') seq',
  'SELECT ''[]''')
FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
  AND n.nspname !~ '^pg_(temp|toast_temp)_[0-9]+$'
  AND current_setting('transaction_read_only')='on' AND inet_server_addr() IS NULL
\gexec
