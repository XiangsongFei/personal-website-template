// Synthetic, only imported by tests. No live project or trust material.
export function mainClusterIdentity(scope) {
  const {organizationId,projectName,project,databaseHost,caSha256,createdAt,serverVersionNum}=scope;
  const projectCreatedAt=createdAt-60000;
  const version='17.'+(serverVersionNum-170000)+'.0.002';
  const systemDigest='a'.repeat(64),bootMicros=String((createdAt-10000)*1000);
  const row={project,cluster:'main',pg:serverVersionNum,systemDigest,bootMicros,
    database:'postgres',reader:'postgres',tls:true,observedAt:createdAt-500};
  return {
    approved:{...scope,projectCreatedAt,version,systemDigest,bootMicros},
    management:{...row,organizationId,name:projectName,region:'ap-southeast-1',status:'ACTIVE_HEALTHY',
      host:databaseHost,version,projectCreatedAt},
    ca:{source:'supabase-dashboard',project,sha256:caSha256},
    direct:{...row,host:databaseHost,port:5432,sslmode:'verify-full',caSha256}
  };
}

// Only the simulated handshake test installs this driver.
export class Client {
  constructor(config){this.config=config;this.connection={}}
  connect(){throw Error('unexpected connect')}
  query(){throw Error('unexpected query')}
  end(){throw Error('unexpected close')}
}
