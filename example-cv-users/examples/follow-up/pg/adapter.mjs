// Backend boundary only. Integrate with an authenticated caller and an
// independently checked directory. No HTTP handler or production connection.
const statement='select cv_contact_candidate.transition($1,$2,$3,$4,$5,$6,$7) as decision';
export function adapter({transaction,principal,intentFor,resolveChoice}){
 return async function visit(record,action='read',revision=null,choice=null){
  return transaction(async db=>{
   const who=await principal(db);
   if(!who)throw Error('LOGIN_REQUIRED');
   const binding=await intentFor(db,record,who);
   if(!binding||binding.record!==record||!binding.intent||!binding.job)throw Error('UNAVAILABLE');
   const result=await db.query(statement,[who,record,action,revision,binding.intent,binding.job,choice]);
   if(result.rows.length!==1)throw Error('UNAVAILABLE');
   const {selected,...state}=result.rows[0].decision;
   if(!selected||state.stale||state.state!=='shared'||action!=='read')return state;
   const address=await resolveChoice(db,binding.person,selected);
   if(!/^[a-z0-9_-]{1,48}@example\.invalid$/i.test(address))throw Error('SYNTHETIC_ONLY');
   return {...state,address};
  });
 };
}
