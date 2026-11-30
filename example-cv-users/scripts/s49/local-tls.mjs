import assert from 'node:assert/strict';
import {createPrivateKey,X509Certificate} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';

export const strictLocalTls=process.env.S411_SHARE_FINAL_TLS==='1';
const folder='.runtime/s4-11-share/final-native-tls';
let identity;

export function readStrictLocalIdentity(){
  assert.ok(strictLocalTls,'Final evidence requires validated TLS');
  if(identity)return identity;
  const directory=realpathSync(folder);
  assert.equal(directory,join(realpathSync('.runtime/s4-11-share'),'final-native-tls'));
  const stat=lstatSync(directory);
  assert.ok(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0);
  function material(name){
    const path=join(directory,name);
    const status=lstatSync(path);
    assert.ok(status.isFile()&&status.uid===process.getuid()&&(status.mode&0o077)===0);
    return readFileSync(path);
  }
  const ca=material('ca.pem'),cert=material('server.pem'),key=material('server.key');
  const leaf=new X509Certificate(cert);
  assert.ok(leaf.validFromDate<Date.now()&&leaf.validToDate>Date.now());
  assert.equal(leaf.checkHost('localhost'),'localhost');
  assert.equal(leaf.checkIP('127.0.0.1'),'127.0.0.1');
  assert.ok(leaf.checkPrivateKey(createPrivateKey(key)));
  assert.ok(leaf.verify(new X509Certificate(ca).publicKey));
  identity={ca,cert,key,fingerprint:leaf.fingerprint256};
  return identity;
}

export function localTlsRequestOptions(){
  return strictLocalTls?{rejectUnauthorized:true,ca:readStrictLocalIdentity().ca}:{rejectUnauthorized:false};
}
