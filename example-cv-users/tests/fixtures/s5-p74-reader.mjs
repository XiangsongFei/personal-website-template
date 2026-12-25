// Local disposable fixture only. Never requests network or production credentials.
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {jsonSQL} from '../../scripts/s5/postgres-repository.mjs';
const deny=(op,code='42501')=>assert.rejects(op,{code});
export async function protectSyntheticSessions(f){
 // Match the production FORCE RLS contract without excluding the synthetic
 // session relation from the real migration's full-prefix security guard.
 // Only the disposable fixture owner can read or maintain these sessions.
 await f.sql(`ALTER TABLE cv_product_private.s5_test_sessions ENABLE ROW LEVEL SECURITY;
 ALTER TABLE cv_product_private.s5_test_sessions FORCE ROW LEVEL SECURITY;
 CREATE POLICY local_p74_session_owner ON cv_product_private.s5_test_sessions TO postgres USING(true) WITH CHECK(true);`);

}
const readerInstall="SET ecv.s5_target='signed-read-v1-closed';\n"+readFileSync('supabase/candidates/s5-p74/03-reader.sql','utf8');
const keyInstall=readFileSync('supabase/candidates/s5-p74/04-reader-key.sql','utf8');
function localRecipient(t){
 const home=mkdtempSync(join(tmpdir(),'p74-reader-test-'));
 const env={PATH:process.env.PATH,HOME:home,GNUPGHOME:home};
 const gpg=(args,input)=>execFileSync('gpg',['--no-options','--batch','--quiet',...args],
   {env,input,stdio:['pipe','pipe','pipe'],timeout:20000});
 t.after(()=>{try{execFileSync('gpgconf',['--kill','gpg-agent'],{env,timeout:6000});}finally{rmSync(home,{recursive:true,force:true});}});
 const batch=['--pinentry-mode','loopback','--passphrase',''];
 gpg([...batch,'--quick-generate-key','S5 P74 Synthetic <no-reply@example.invalid>','rsa3072','cert','1d']);
 const fingerprint=gpg(['--with-colons','--list-keys']).toString('ascii').split('\n').find(line=>line.startsWith('fpr:')).split(':')[9];
 gpg([...batch,'--quick-add-key',fingerprint,'rsa3072','encr','1d']);
 return {armor:gpg(['--armor','--export']).toString('ascii'),open:sealed=>gpg(['--decrypt'],Buffer.from(sealed,'hex'))};
}
export async function localSignedReader(t,f){
 await f.sql(readerInstall);
 await deny(f.sql(readerInstall));
 const recipient=localRecipient(t);
 const scope="SET ecv.s5_target='signed-read-v1-key'; SET ecv.s5_recipient=$pub$"+recipient.armor+"$pub$;\n";
 const sealed=await f.sql(scope+keyInstall);
 assert.match(sealed,/^[a-f0-9]{512,}$/);
 const key=recipient.open(sealed);
 t.after(()=>key.fill(0));
 assert.ok(key.length===64&&key.every(c=>c>=48&&c<=57||c>=97&&c<=102));
 await deny(f.sql(scope+keyInstall));
 const wire=(label,origin,changes={})=>JSON.stringify({aud:'site-reader-v1',label,origin,nonce:randomUUID(),at:Math.floor(Date.now()/1000),...changes});
 const readWire=async(payload,proof,role='anon')=>{
   assert.ok(['anon','authenticated'].includes(role));
   const result=await f.sql(`BEGIN; SET LOCAL ROLE ${role}; SET LOCAL request.method='POST';
   SELECT public.ecv_s5_visit_v1(d->>'payload',d->>'proof') FROM (SELECT ${jsonSQL({payload,proof})} d) q; COMMIT;`,'authenticator');
   return JSON.parse(result);
 };
 const read=async(label,origin,changes={},overrideProof,role='anon')=>{
   const payload=wire(label,origin,changes);
   const proof=overrideProof??createHmac('sha256',key).update(payload).digest('hex');
   return readWire(payload,proof,role);
 };
 await deny(f.sql("SET ROLE anon; SELECT cv_s5_gate.current_site('atlas')",'authenticator'));
 await deny(f.sql("SET ROLE anon; SELECT count(*) FROM cv_s5_gate.reader_key",'authenticator'));
 return {read,readWire,key};
}
