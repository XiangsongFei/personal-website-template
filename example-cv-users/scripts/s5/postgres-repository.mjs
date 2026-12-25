import {uuid} from '../../lib/business/protocol.mjs';

// psql reads stdin only. Encode the untrusted JSON as data, never as SQL
// or psql commands. Every call uses a new private connection.
export const jsonSQL=value=>"convert_from(decode('"+Buffer.from(JSON.stringify(value)).toString('hex')+"','hex'),'UTF8')::jsonb";
const asUuid=value=>{
  if(!uuid(value))throw Error('Invalid actor');
  return "'"+value+"'::uuid";
};

export function postgresRepository(db){
  async function ownerQuery({uid,sid},op,input){
    if(!uuid(uid)||!uuid(sid))throw Error('Missing verified actor');
    const query=op==='j6_owner_release'?
      "site_api.s5_text_release((a->>'target')::uuid,a->>'view_key',nullif(a->'command','null'::jsonb))":
      op==='j5_owner_appearance'?
      "site_api.j5_owner_appearance((a->>'target')::uuid,a->>'action',nullif(a->'command','null'::jsonb))":
      "site_api.s5_draft("+jsonSQL(op)+"#>>'{}',a)";
    const result=await db.sql(`BEGIN;
      SET LOCAL statement_timeout='6s';
      SET LOCAL request.jwt.claims='{"sub":"${uid}","session_id":"${sid}"}';
      SELECT ${query} FROM (SELECT ${jsonSQL(input)} AS a) body;
      COMMIT;`,'s5_gateway');
    return JSON.parse(result);
  }
  async function visitorQuery(hostname){
    return JSON.parse(await db.sql(`SELECT site_api.j6_current_public_release(${jsonSQL(hostname)}#>>'{}');`,'s5_visitor'));
  }
  async function register({id,sid}){
    await db.sql(`INSERT INTO site_private.local_sessions VALUES(${asUuid(id)},${asUuid(sid)},clock_timestamp()+interval '1 hour');`,'s5_identity');
  }
  async function revoke({id,sid}){
    await db.sql(`DELETE FROM site_private.local_sessions WHERE uid=${asUuid(id)} AND sid=${asUuid(sid)};`,'s5_identity');
  }
  return {ownerQuery,visitorQuery,register,revoke};
}
