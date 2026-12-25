// Build the closed migration from the exact previous reviewed source.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {p74Install} from './p74-install.mjs';
const load=(path)=>readFileSync(new URL('../../supabase/candidates/'+path+'.sql',import.meta.url),'utf8');
const digest=(body)=>createHash('sha256').update(body).digest('hex');
function once(s,old,next){if(s.split(old).length!==2)throw Error('P75 predecessor drift: '+old);return s.replace(old,()=>next);}
function routine(s,name,delimiter){const start=s.indexOf(name),a=s.indexOf(delimiter,start),b=s.indexOf(delimiter,a+delimiter.length);
 if(start<0||a<0||b<0)throw Error('P75 function missing');return {source:s.slice(start,b+delimiter.length)+';',body:s.slice(a+delimiter.length,b)};}
export function p75Install(actorHash){
 if(!/^[a-f0-9]{64}$/.test(actorHash))throw Error('actor pin');
 const old=p74Install(actorHash);
 const release=routine(old,'CREATE OR REPLACE FUNCTION cv_product_api.s5_release(','$$');
 const route=routine(load('s5-p74/03-reader'),'CREATE FUNCTION cv_s5_gate.is_current_route(','$$');
 const slug=routine(load('s5-general/01-workspaces'),'CREATE FUNCTION cv_product_private.s5_slug_exists(','$$');
 let sql=load('s5-p75/01-rename');
 sql=once(sql,'-- @pins',[
  ['actor',actorHash],['release',digest(release.body)],['route',digest(route.body)],['slug',digest(slug.body)]
 ].map(([name,hash])=>"SET LOCAL ecv."+name+"_hash='"+hash+"';").join('\n'));
 sql=once(sql,'-- @route',once(once(route.source,'CREATE FUNCTION','CREATE OR REPLACE FUNCTION'),
  'c.site_id=d.site_id AND c.owner_id=d.owner_id AND c.slug=d.slug\n          AND c.publication_revision=revision AND c.route_state=route',
  `c.site_id=d.site_id AND c.owner_id=d.owner_id AND c.publication_revision=revision
          AND (c.slug=d.slug AND c.route_state=route OR route='reserved' AND EXISTS(
            SELECT FROM cv_product_private.s5_address_changes r
            WHERE r.site_id=d.site_id AND r.owner_id=d.owner_id AND r.new_slug=d.slug
              AND r.publication_revision=revision AND r.snapshot_id=c.snapshot_id))`));
 sql=once(sql,'-- @operation',load('s5-p75/02-operation'));
 sql=once(sql,'-- @release',once(release.source,' END IF;\n u:=cv_product_private.s5_lock(target);',
  ` END IF;
 IF view_key IN ('rename-status','rename-check','rename','rename-receipt') THEN
   RETURN cv_product_private.s5_rename_address(target,view_key,command);
 END IF;
 u:=cv_product_private.s5_lock(target);`));
 return sql;
}
export function p75Control(op){
 if(op!=='on'&&op!=='off')throw Error('invalid rename control');
 return once(load('s5-p75/03-control'),'-- @setting',"SET LOCAL ecv.s5_rename='"+op+"';");
}
