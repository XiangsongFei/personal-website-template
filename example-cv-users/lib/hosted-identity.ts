// Pure validation of an operator-reviewed, build-time record. Never take this from a request.
export type DatabaseReading = {
  project:string; cluster:string; pg:number; systemDigest:string; bootMicros:string;
  database:'postgres'; reader:'postgres'; tls:true; observedAt:number;
};
export type Scope = {
  organizationId:string; project:string; projectName:string; databaseHost:string;
  cluster:string; serverVersionNum:number; caSha256:string; createdAt:number; expiresAt:number;
};
export type HostedIdentity = {
  approved:Scope & {systemDigest:string; bootMicros:string; projectCreatedAt:number; version:string};
  management:DatabaseReading & {
    organizationId:string; name:string; region:string; status:string;
    host:string; version:string; projectCreatedAt:number;
  };
  ca:{source:'supabase-dashboard';project:string;sha256:string};
  direct:DatabaseReading & {host:string;port:5432;sslmode:'verify-full';caSha256:string};
};

const hash=/^[0-9a-f]{64}$/;
// Historical S3, retired Hosted and the failed V5 target cannot be recycled.
const retired=['vellypyadcxkvqftsbrg','kkrunaccewquetvuhzxe','dohzefpmhnzbmmmoyncx'];

export function directHost(project:string){
  if(typeof project!=='string'||!/^[a-z]{20}$/.test(project)||retired.includes(project)||
     project==='makwjnbubmrmopjhzror') throw Error('HOSTED_PROJECT');
  return 'db.'+project+'.supabase.co';
}

// A read permit precedes business approval. It cannot be used to open services.
export function checkReadPermit(scope:Scope,m:HostedIdentity['management'],ca:HostedIdentity['ca']){
  const host=directHost(scope.project);
  const minor=scope.serverVersionNum-170000;
  const now=Date.now();
  if(scope.organizationId!=='hwrahfowwsmukqccyybf'||scope.databaseHost!==host||
     typeof scope.projectName!=='string'||!scope.projectName||scope.cluster!=='main'||![170011,170012].includes(scope.serverVersionNum)||
     typeof scope.caSha256!=='string'||!hash.test(scope.caSha256)||
     !Number.isSafeInteger(m.projectCreatedAt)||!Number.isSafeInteger(scope.createdAt)||
     !Number.isSafeInteger(scope.expiresAt)||!(0<m.projectCreatedAt&&m.projectCreatedAt<=scope.createdAt&&
     scope.createdAt<=now&&now<scope.expiresAt&&scope.expiresAt<=m.projectCreatedAt+86400000))
    throw Error('HOSTED_APPROVAL');
  if(m.organizationId!==scope.organizationId||m.name!==scope.projectName||m.region!=='ap-southeast-1'||
     m.status!=='ACTIVE_HEALTHY'||m.host!==host||m.project!==scope.project||
     typeof m.version!=='string'||!/^17\.(11|12)\.\d+\.\d+$/.test(m.version)||
     Number(m.version.split('.')[1])!==minor||m.pg!==scope.serverVersionNum||m.cluster!==scope.cluster||
     m.reader!=='postgres'||m.database!=='postgres'||m.tls!==true||
     typeof m.systemDigest!=='string'||!hash.test(m.systemDigest)||typeof m.bootMicros!=='string'||
     !/^[1-9][0-9]{15}$/.test(m.bootMicros)||!Number.isSafeInteger(m.observedAt)||
     m.observedAt<m.projectCreatedAt||m.observedAt>now||Number(m.bootMicros)>m.observedAt*1000)
    throw Error('HOSTED_MANAGEMENT');
  if(ca.source!=='supabase-dashboard'||ca.project!==scope.project||ca.sha256!==scope.caSha256)
    throw Error('HOSTED_CA');
}

// Scope is supplied by the caller's own approved product boundary, not inferred from observations.
export function bindHostedIdentity(scope:Scope,record:HostedIdentity){
  const {approved:a,management:m,direct:d,ca}=record;
  checkReadPermit(scope,m,ca);
  if(a.version!==m.version||a.projectCreatedAt!==m.projectCreatedAt||
     a.project!==scope.project||a.organizationId!==scope.organizationId||a.projectName!==scope.projectName||
     a.databaseHost!==scope.databaseHost||a.cluster!==scope.cluster||a.serverVersionNum!==scope.serverVersionNum||
     a.caSha256!==scope.caSha256||a.createdAt!==scope.createdAt||a.expiresAt!==scope.expiresAt||
     a.systemDigest!==m.systemDigest||a.bootMicros!==m.bootMicros)throw Error('HOSTED_APPROVAL');
  if(d.host!==scope.databaseHost||d.port!==5432||d.sslmode!=='verify-full'||d.caSha256!==a.caSha256)
    throw Error('HOSTED_DIRECT');
  for(const row of [m,d]){
    if(row.project!==a.project||row.pg!==a.serverVersionNum||row.cluster!==a.cluster||
       row.systemDigest!==a.systemDigest||row.bootMicros!==a.bootMicros||
       row.reader!=='postgres'||row.database!=='postgres'||row.tls!==true||
       !Number.isSafeInteger(row.observedAt)||row.observedAt<a.projectCreatedAt||
       row.observedAt>a.createdAt||Number(a.bootMicros)>row.observedAt*1000)
      throw Error('HOSTED_DATABASE_IDENTITY');
  }
  return Object.freeze({systemDigest:a.systemDigest,bootMicros:a.bootMicros});
}
