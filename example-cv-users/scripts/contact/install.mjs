import {readFileSync} from 'node:fs';
const load=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const start=`BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='20s';
SELECT pg_advisory_xact_lock(3303,5);
DO $$ BEGIN
 IF current_setting('ecv.contact_review',true) IS DISTINCT FROM 'isolated-v1' OR current_user<>'postgres'
 OR session_user<>current_user OR to_regprocedure('cv_recruit.run(jsonb)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure AND proowner='ecv_product_writer'::regrole AND prosecdef)
 THEN RAISE insufficient_privilege;END IF;
END $$;
GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA cv_recruit TO ecv_product_writer;
`;
const end=`RESET ROLE;
REVOKE CREATE ON SCHEMA cv_recruit FROM ecv_product_writer;
REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
COMMIT;`;
const marker=" IF op='modules' THEN";
const hook=" IF op='workspaceExchange' THEN RETURN cv_contact_candidate.visit(u,x); END IF;";
function wire(up){
 const before=up?marker:hook+'\n'+marker,after=up?hook+'\n'+marker:marker;
 return `SET LOCAL ROLE ecv_product_writer;
DO $change$ DECLARE src text:=pg_get_functiondef('cv_recruit.run(jsonb)'::regprocedure);
BEGIN
 IF length(src)-length(replace(src,$match$${before}$match$,''))<>length($match$${before}$match$)
 OR (strpos(src,'workspaceExchange')>0) IS DISTINCT FROM ${!up} THEN RAISE EXCEPTION 'INCOMPATIBLE_ROUTER';END IF;
 EXECUTE replace(src,$match$${before}$match$,$next$${after}$next$);
END $change$;
`;
}
export function install(){
 const src=load('../../examples/follow-up/pg/up.sql');
 if(!src.includes('BEGIN;')||!src.trim().endsWith('COMMIT;'))throw Error('UNRECOGNIZED_BASE');
 return start+src.slice(src.indexOf('BEGIN;')+6,src.lastIndexOf('COMMIT;'))+load('service.sql')+wire(true)+end;
}
export function rollback(){
 return start+wire(false)+`RESET ROLE;
-- The application does not own auth.users. Leave the listener inert. Physical
-- removal is a separate step for its table owner.
CREATE OR REPLACE FUNCTION cv_contact_candidate.rotate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $inactive$
 BEGIN RETURN NEW; END $inactive$;
REVOKE USAGE ON SCHEMA cv_contact_candidate FROM ecv_product_writer;
UPDATE cv_contact_candidate.choices SET enabled=false;
UPDATE cv_contact_candidate.exchange SET directory_changed=false WHERE directory_changed;
WITH retired AS (UPDATE cv_contact_candidate.exchange SET state='closed',revision=revision+1,updated=clock_timestamp(),selected=NULL,visible_until=NULL
 WHERE state IN ('waiting','agreed','chosen','confirming','shared') RETURNING id,revision,updated)
 INSERT INTO cv_contact_candidate.events SELECT id,revision,'rollback','closed',updated FROM retired;
`+end;
}
