// Adapter for the synthetic HR exercise only. No payments, model or real
// recruitment commands. Resolve org and member inside the host, never from UI.
export function simulatedAccess(plans, {membership, clock}) {
 function scope(){
  const m=membership();
  if(!m || m.simulation!==true || m.active!==true || m.verified!==true || !Number.isSafeInteger(m.expires)
   || !Number.isSafeInteger(clock()) || m.expires<=clock() || !['owner','hr','admin'].includes(m.role)
   || !/^[a-z0-9-]{1,26}$/i.test(m.actor??'') || !m.org)throw Error('DENIED');
  return m;
 }
 function summary(){
  const m=scope(),s=plans.report(m.org);
  return {simulation:true,version:s.seq,remaining:s.available,status:s.current?.state??'none',expires:s.current?.expires??null};
 }
 function consume({request,version,grant}){
  const m=scope();
  if(!/^[a-z0-9-]{1,32}$/i.test(request??''))throw Error('REQUEST');
  return plans.change({org:m.org,action:'use',expected:version,request:m.actor.length+'-'+m.actor+'-'+request,ref:grant,units:1});
 }
 return {summary,consume};
}
