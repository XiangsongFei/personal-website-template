import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

test('Provider sender and TLS-only probe share a verified loopback tunnel and deadline',()=>{
  const cwd=mkdtempSync(join(tmpdir(),'j7-proxy-test-'));
  const env={PATH:process.env.PATH,TMPDIR:process.env.TMPDIR};
  const ssl=(...args)=>{
    const result=spawnSync('openssl',args,{cwd,env,encoding:'utf8',timeout:5000});
    assert.equal(result.status,0,result.error?.message??result.stderr);
  };
  try{
    writeFileSync(join(cwd,'config'),[
      '[req]','prompt=no','distinguished_name=dn','[dn]','CN=J7 fixture',
      '[v3_ca]','basicConstraints=critical,CA:TRUE','keyUsage=critical,keyCertSign,cRLSign','',
    ].join('\n'));
    ssl('req','-new','-x509','-newkey','rsa:2048','-nodes','-days','1','-config','config',
      '-extensions','v3_ca','-keyout','cak','-out','ca');
    for(const [name,hostname] of [['right','api.openai.com'],['wrong','fixture.invalid']]){
      const key=name==='right'?['-newkey','rsa:2048','-nodes','-keyout','k']:['-key','k'];
      ssl('req','-new','-config','config',...key,'-subj','/CN='+hostname,'-out','r');
      writeFileSync(join(cwd,'ext'),'subjectAltName=DNS:'+hostname+'\n');
      ssl('x509','-req','-in','r','-CA','ca','-CAkey','cak','-CAcreateserial','-days','1','-extfile','ext','-out',name);
    }
    ssl('req','-new','-config','config','-x509','-key','k','-subj','/CN=api.openai.com','-days','1','-out','foreign');
    const fixture=fileURLToPath(new URL('./fixtures/j7-provider-loopback.mjs',import.meta.url));
    const result=spawnSync(process.execPath,[fixture,cwd],{
      env:{...env,NODE_EXTRA_CA_CERTS:join(cwd,'ca')},encoding:'utf8',timeout:35_000,
    });
    assert.equal(result.status,0,result.error?.message??result.stderr+result.stdout);
    assert.match(result.stdout,/FIXTURES_CLOSED\n$/);
  }finally{
    rmSync(cwd,{recursive:true,force:true});
  }
});
