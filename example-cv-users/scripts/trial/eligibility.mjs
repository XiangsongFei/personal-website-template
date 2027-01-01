// Offline renderer only. Use the existing signed request path. No public
// function, table grant, change to staff or certificate can be produced here.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {TARGET} from '../../lib/config.ts'

const read=name=>readFileSync(new URL('../../supabase/candidates/recruitment/'+name+'.sql',import.meta.url),'utf8')
const sha=s=>createHash('sha256').update(s).digest('hex')
const supported={
 original:'89661cac67287ce8974e7bb4dea604de2e42c9aa8db13f96efdc2a3fa290d342',
 members:'1da3d5ad52e4391bff8e8446bd859a61628f7305d85b853c5a002c7339aec214',
 'original-contact':'48fbcf8013c59957f1bcee67c92305812ba96feb3255bf67699fb67240365bcd',
 'members-contact':'5d386010752892b745ffb39044861180cfe66105f73e85ba20d18a202ebc7bf8'
}
// Directory presentation is filtered. A suspended team can have members
// even if the directory is empty. Never ask for organization or profile data.
const projection=` IF op='simReviewerScope' THEN
  IF x-ARRAY['op','reviewer']<>'{}' OR jsonb_typeof(x->'reviewer') IS DISTINCT FROM 'string'
    OR NOT cv_recruit.permitted(u,9) OR NOT cv_recruit.permitted(u,11)
   THEN RAISE insufficient_privilege; END IF;
  RETURN (SELECT jsonb_build_object('actorClear',bool_and(ok) FILTER(WHERE a=u),
     'reviewerClear',bool_and(ok) FILTER(WHERE a=(x->>'reviewer')::uuid))
   FROM (SELECT a,cv_recruit.live(a) AND cv_recruit.permitted(a,9) AND cv_recruit.permitted(a,11)
     AND NOT EXISTS(SELECT FROM cv_recruit.staff WHERE account=a)
     AND NOT EXISTS(SELECT FROM cv_recruit.orgs WHERE owner_id=a)
     AND NOT EXISTS(SELECT FROM cv_recruit.members WHERE account=a) AS ok
    FROM (VALUES(u),((x->>'reviewer')::uuid)) AS ids(a)) checked);
 END IF;
`

export function reviewerSQL(variant,direction='check'){
 if(!Object.hasOwn(supported,variant)||!['check','up','down'].includes(direction))throw Error('UNSUPPORTED')
 const parts=read('router').split('$run$')
 const marker=" IF op='modules' THEN"
 if(parts.length!==3||parts[1].split(marker).length!==2)throw Error('ROUTER')
 let src=parts[1].replace('__EVENT_CONTRACT__',()=>read('event-contract'))
 if(variant.startsWith('members'))src=src.replace(marker,()=>read('member-access')+marker)
 if(variant.endsWith('-contact'))src=src.replace(marker," IF op='workspaceExchange' THEN RETURN cv_contact_candidate.visit(u,x); END IF;\n"+marker)
 if(sha(src)!==supported[variant])throw Error('PREDECESSOR')
 const next=src.replace(marker,()=>projection+marker)
 if(direction==='check')return `SELECT CASE encode(sha256(convert_to(prosrc,'UTF8')),'hex')
 WHEN '${sha(src)}' THEN 'before' WHEN '${sha(next)}' THEN 'installed'
 ELSE 'unsupported' END AS trial_scope FROM pg_catalog.pg_proc
 WHERE oid='cv_recruit.run(jsonb)'::regprocedure;`
 const [before,after]=direction==='up'?[src,next]:[next,src]
 // Inherit the exact existing transaction, role, TLS, project and post-check
 // requirements. Require a distinct same-session acknowledgement per direction.
 const frame=read('member-transition')
 if(!frame.includes('-- @replace-router')||!frame.includes('ecv.member_access')||
    !frame.includes('isolated-__DIRECTION__'))throw Error('ENVELOPE')
 return frame.replace('ecv.member_access','ecv.sim_reviewer')
  .replace('isolated-__DIRECTION__','simulation-review-v1-'+direction)
  .replaceAll('__PROJECT__',TARGET)
  .replaceAll('__BEFORE__',sha(before)).replaceAll('__AFTER__',sha(after))
  .replace('-- @replace-router',()=>parts[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')+
    '$run$'+after+'$run$;')
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [variant,direction]=process.argv.slice(2)
 console.log(reviewerSQL(variant,direction))
}
