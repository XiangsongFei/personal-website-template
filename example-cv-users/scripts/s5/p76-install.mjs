// Offline candidate assembled only from the exact reviewed P75 predecessor.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {p75Install} from './p75-install.mjs';
const load=name=>readFileSync(new URL('../../supabase/candidates/s5-p76/'+name+'.sql',import.meta.url),'utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
function replace(s,a,b){if(s.split(a).length!==2)throw Error('P76 predecessor drift');return s.replace(a,()=>b);}
export function p76Install(actorHash){
  if(!/^[0-9a-f]{64}$/.test(actorHash))throw Error('actor pin');
  const old=p75Install(actorHash),start=old.indexOf('CREATE OR REPLACE FUNCTION cv_product_api.s5_release(');
  const end=old.indexOf('END $$;',start);
  if(start<0||end<0)throw Error('P75 release missing');
  const release=old.slice(start,end+7);
  const next=replace(release," IF view_key IN ('address','check','reserve')",`
 IF view_key IN ('history-list','history-detail') THEN
   RETURN cv_product_private.s5_committed_history(target,view_key,command);
 END IF;
 IF view_key IN ('address','check','reserve')`);
  return replace(replace(replace(load('01-install'),'-- @pins',
    "SET LOCAL ecv.actor_hash='"+actorHash+"';\nSET LOCAL ecv.release_hash='"+hash(release.split('$$')[1])+"';"),
    '-- @history',load('02-history')),'-- @release',next);
}
export function p76Control(enabled){
  if(typeof enabled!=='boolean')throw Error('control');
  return replace(load('03-control'),'-- @setting',"SET LOCAL ecv.s5_history='"+(enabled?'on':'off')+"';");
}
