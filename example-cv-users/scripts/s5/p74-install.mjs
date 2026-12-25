// Offline assembler. Preserve the V61 owner RPC, signed transport, saved-only
// projection, CAS and receipt format. Reject source drift before generating SQL.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {generalInstall} from './general-install.mjs';

const sql=name=>readFileSync(new URL('../../supabase/candidates/s5-p74/'+name+'.sql',import.meta.url),'utf8');
function once(source,anchor,replacement){
  if(source.split(anchor).length!==2)throw Error('Unexpected P7 predecessor: '+anchor);
  return source.replace(anchor,()=>replacement);
}
function between(source,start,end,replacement){
  const from=source.indexOf(start),to=source.indexOf(end,from);
  if(from<0||to<=from)throw Error('P7 source boundary missing');
  return once(source,source.slice(from,to),replacement);
}

export function p74Install(actorHash){
  if(typeof actorHash!=='string'||!/^[a-f0-9]{64}$/.test(actorHash))throw Error('Missing actor pin');
  const base=generalInstall(actorHash);
  const start=base.indexOf('CREATE OR REPLACE FUNCTION cv_product_api.s5_release(');
  const stop=base.indexOf('END $$;',start);
  if(start<0||stop<start)throw Error('P7 release function missing');
  let fn=base.slice(start,stop+7);
  if(createHash('sha256').update(fn.split('$$')[1]).digest('hex')!=='d219c4e38f317ad6da42dec13ea2e6be806b1100efbf900e4b9b5183d07f59d6')
    throw Error('Review V61 release changes before assembly');
  fn=once(fn,' request_key uuid;',` cfg cv_product_private.s5_policy%ROWTYPE; route text; pinned text; domain_slug text;
 policy_gen xid; domain_gen xid; publishable boolean; formal boolean:=false;
 proof jsonb; issued timestamptz; endpoint text; hits int;
 request_key uuid;`);
  fn=once(fn," IF view_key IN ('address','check','reserve') THEN",` IF session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR current_setting('request.method',true) IS DISTINCT FROM 'POST' THEN RAISE insufficient_privilege; END IF;
 IF view_key IN ('address','check','reserve') THEN
   IF view_key IN ('check','reserve') THEN
    INSERT INTO cv_product_private.s5_lookup_windows AS l(owner_id,since_at,attempts)
      VALUES(u,clock_timestamp(),1) ON CONFLICT(owner_id) DO UPDATE SET
        since_at=CASE WHEN l.since_at<=clock_timestamp()-interval '1 hour' THEN clock_timestamp() ELSE l.since_at END,
        attempts=CASE WHEN l.since_at<=clock_timestamp()-interval '1 hour' THEN 1 ELSE l.attempts+1 END
     RETURNING attempts INTO hits;
    IF hits>(SELECT hourly_addresses FROM cv_product_private.s5_policy WHERE singleton) THEN RAISE SQLSTATE 'PT429'; END IF;
   END IF;`);
  fn=once(fn,'SELECT a.slug,a.publication_revision INTO addr,revision',
    'SELECT a.slug,a.publication_revision,a.route_state INTO addr,revision,pinned');
  fn=once(fn,' status:=jsonb_build_object(',` SELECT p.* INTO STRICT cfg FROM cv_product_private.s5_policy p WHERE p.singleton;
 SELECT p.xmin INTO STRICT policy_gen FROM cv_product_private.s5_policy p WHERE p.singleton;
 SELECT domain.state,domain.slug,domain.xmin INTO route,domain_slug,domain_gen
   FROM cv_product_private.s5_domains domain WHERE domain.owner_id=u AND domain.site_id=target;
 -- Keep the original URL even while suspended. Never redirect an existing
 -- snapshot to another host or path based on a new DNS state.
 IF pinned IS NOT NULL THEN
   endpoint:=CASE pinned WHEN 'verified' THEN 'https://'||addr||'.sites.example-cv.com'
      ELSE 'https://sites.example-cv.com/'||addr END;
 END IF;
 publishable:=coalesce(cfg.publish_enabled AND cfg.visitor_enabled
   AND (cfg.first_enabled OR current_event.snapshot_id IS NOT NULL)
   AND (route='verified' OR (route='reserved' AND cfg.path_ready))
   AND (pinned IS NULL OR (pinned=route AND addr=domain_slug))
   AND NOT EXISTS(SELECT FROM cv_product_private.s5_publish_stops b WHERE b.owner_id=u)
   AND NOT EXISTS(SELECT FROM cv_product_private.s5_site_stops s WHERE s.site_id=target),false);
 status:=jsonb_build_object(`);
  fn=once(fn,"'verifiedOrigin','https://'||addr||'.sites.example-cv.com'","'verifiedOrigin',endpoint");
  fn=once(fn,"'publishing',(SELECT publish_enabled FROM cv_product_private.s5_policy WHERE singleton)","'publishing',publishable");
  fn=once(fn,"  desired:=command->>'slug';",`  IF command ? 'purpose' THEN
   IF command->>'purpose' IS DISTINCT FROM 'public-link-noindex-v1' OR NOT publishable THEN RAISE insufficient_privilege; END IF;
   formal:=true;
   command:=command-'purpose';
  END IF;
  desired:=command->>'slug';
  IF domain_slug IS DISTINCT FROM desired THEN RAISE insufficient_privilege; END IF;`);
  // A formal review is always a fresh version, never an older draft review.
  fn=once(fn,'WHERE r.owner_id=u AND r.site_id=target AND r.actor_sid=sid AND r.publication_revision=revision',
    'WHERE NOT formal AND r.owner_id=u AND r.site_id=target AND r.actor_sid=sid AND r.publication_revision=revision');
  fn=once(fn,'  PERFORM cv_product_private.s5_lock(target);\n  RETURN jsonb_build_object(\'versionId\'',`  INSERT INTO cv_product_private.s5_review_heads(owner_id,site_id,version_id,route_state,policy_generation,domain_generation)
   VALUES(u,target,source,CASE WHEN formal THEN route END,policy_gen,domain_gen)
   ON CONFLICT(site_id) DO UPDATE SET version_id=excluded.version_id,route_state=excluded.route_state,
    policy_generation=excluded.policy_generation,domain_generation=excluded.domain_generation;
  PERFORM cv_product_private.s5_lock(target);
  IF formal THEN
   SELECT r.created_at INTO STRICT issued FROM cv_product_private.s5_reviews r
     WHERE r.owner_id=u AND r.site_id=target AND r.version_id=source;
   endpoint:=CASE route WHEN 'verified' THEN 'https://'||desired||'.sites.example-cv.com'
      ELSE 'https://sites.example-cv.com/'||desired END;
   RETURN jsonb_build_object('versionId',source,'revision',revision,'origin',endpoint,'snapshot',fresh_snapshot,
     'routeState',route,'expiresAt',to_char((issued+interval '15 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  RETURN jsonb_build_object('versionId'`);
  fn=between(fn," IF view_key='submit' AND command->>'action'='publish' THEN"," IF view_key IS NULL OR view_key NOT IN ('submit','receipt')",` IF command->>'action'='publish' THEN
  proof:=command->'confirmation';
  IF jsonb_typeof(proof) IS DISTINCT FROM 'object' OR proof->'accept' IS DISTINCT FROM 'true'::jsonb
     OR proof->'version' IS DISTINCT FROM command->'sourceVersionId'
  THEN RAISE insufficient_privilege; END IF;
  command:=command-'confirmation';
 END IF;
`);
  fn=once(fn,"jsonb_build_array('s5-v1',u,sid,target,command)","jsonb_build_array('s5-p74',u,sid,target,command,proof)");
  fn=between(fn,'  IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND publish_enabled)',
    '  IF prepared.created_at<=',`  IF NOT publishable THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS(SELECT FROM cv_product_private.s5_review_heads h
       WHERE h.owner_id=u AND h.site_id=target AND h.version_id=source AND h.route_state=route
         AND h.policy_generation=policy_gen AND h.domain_generation=domain_gen)
     OR domain_slug IS DISTINCT FROM prepared.slug THEN RAISE SQLSTATE 'PT409'; END IF;
  IF proof IS DISTINCT FROM jsonb_build_object('version',source,'accept',true,'languages',jsonb_build_array('zh','en'),
      'notice','public-link-noindex-v1','contact',prepared.contact,'email',prepared.email,'links',prepared.links,
      'slug',prepared.slug,'routeState',route)
  THEN RAISE insufficient_privilege; END IF;
  IF (SELECT count(*) FROM cv_product_private.s5_confirmations c WHERE c.owner_id=u AND c.version_id IS NOT NULL
    AND c.accepted_at>clock_timestamp()-interval '1 hour')>=cfg.hourly_publications THEN RAISE SQLSTATE 'PT429'; END IF;
`);
  fn=once(fn,' INSERT INTO cv_product_private.s5_events(',` INSERT INTO cv_product_private.s5_confirmations(owner_id,site_id,actor_sid,request_id,publication_revision,
   version_id,snapshot_id,slug,route_state,confirmation,request_digest)
  VALUES(u,target,sid,request_key,revision+1,source,snap_id,coalesce(addr,prepared.slug),coalesce(pinned,route),proof,d);
 INSERT INTO cv_product_private.s5_events(`);
  fn=once(fn,'INSERT INTO cv_product_private.s5_addresses VALUES(u,target,prepared.slug,revision+1)',
    'INSERT INTO cv_product_private.s5_addresses(owner_id,site_id,slug,publication_revision,route_state) VALUES(u,target,prepared.slug,revision+1,route)');
  fn=once(fn,' RETURN cv_product_private.s5_receipt(event);\nEND $$;',` IF snap_id IS NOT NULL AND prepared.created_at<=clock_timestamp()-interval '15 minutes' THEN RAISE SQLSTATE 'PT409'; END IF;
 RETURN cv_product_private.s5_receipt(event);
END $$;`);
  const migration=once(sql('01-release'),'-- @pins',`SET LOCAL ecv.s5_target='p74-self-publishing';
SET LOCAL ecv.actor_hash='${actorHash}';`);
  return once(migration,'-- @release',fn);
}

export function p74Control(op,subject){
  const global=['path-on','path-off','visitor-on','visitor-off','publish-on','publish-off','first-on','first-off','stop-public'];
  const targeted=['account-off','account-on','site-off','site-on'];
  const limits=['hourly-publications','hourly-addresses','hourly-reviews'];
  if(global.includes(op)?subject!==undefined:targeted.includes(op)?
     typeof subject!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(subject):
     !limits.includes(op)||!Number.isSafeInteger(subject)||subject<1||subject>(op==='hourly-addresses'?300:120))
    throw Error('Invalid P74 control');
  return once(sql('02-controls'),'-- @control',`SET LOCAL ecv.s5_control='${op}';
SET LOCAL ecv.s5_subject='${subject??''}';`);
}
