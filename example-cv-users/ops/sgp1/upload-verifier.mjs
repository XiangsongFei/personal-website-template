import { withinPgDeadline } from './pg-deadline.mjs';

const target = 'makwjnbubmrmopjhzror';
const directHost = 'db.' + target + '.supabase.co';
const sessionPooler = /^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/;
const role = 'ecv_owner_upload_verifier_login';
const deadlineMs = 3000;
const recordSql = 'SELECT site_private.record_owner_upload_observation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::integer,$9::text,$10::text) AS recorded';
const identitySql = `SELECT current_database()='postgres' AND session_user=$1::name AND current_user=session_user
  AND pg_catalog.current_setting('role')='none'
  AND pg_catalog.current_setting('transaction_isolation')='read committed' AS authorized,
  pg_catalog.set_config('search_path','pg_catalog',true),
  pg_catalog.set_config('statement_timeout','2000',true),
  pg_catalog.set_config('lock_timeout','1000',true)`;

export function createUploadVerifier({ Client, host, ca, password }) {
  const pooled = typeof host === 'string' && sessionPooler.test(host);
  if ((!pooled && host !== directHost) || typeof Client !== 'function' ||
      typeof ca !== 'string' || !ca.trim() || typeof password !== 'string' || !password.length) {
    throw new Error('UPLOAD_DATABASE_NOT_CONFIGURED');
  }
  const user = pooled ? role + '.' + target : role;

  return async function executeVerifier(sql, values, requestSignal) {
    if (sql !== recordSql || !Array.isArray(values) || values.length !== 10) {
      throw new Error('UPLOAD_DATABASE_SCOPE');
    }
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = requestSignal ? AbortSignal.any([timeout, requestSignal]) : timeout;
    signal.throwIfAborted();
    const client = new Client({
      host, port: 5432, database: 'postgres', user, application_name: role,
      ssl: { ca, servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      connectionTimeoutMillis: deadlineMs, query_timeout: deadlineMs,
      password() {
        signal.throwIfAborted();
        return password;
      },
    });
    client.on('error', () => {});
    const query = (text, parameters) => withinPgDeadline(() => client.query(text, parameters), signal);
    try {
      await withinPgDeadline(() => client.connect(), signal);
      const begin = await query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
      if (begin.command !== 'BEGIN') throw new Error('UPLOAD_DATABASE_TRANSACTION');
      const identity = await query(identitySql, [role]);
      if (identity.command !== 'SELECT' || identity.rows?.length !== 1 || identity.rows[0]?.authorized !== true) {
        throw new Error('UPLOAD_DATABASE_IDENTITY');
      }
      const result = await query(recordSql, values);
      if (result.command !== 'SELECT' || result.rows?.length !== 1 || result.rows[0]?.recorded !== true) {
        throw new Error('UPLOAD_DATABASE_RESULT');
      }
      const commit = await query('COMMIT');
      if (commit.command !== 'COMMIT') throw new Error('UPLOAD_DATABASE_UNKNOWN');
      signal.throwIfAborted();
      return result.rows;
    } finally {
      // Closing discards an incomplete transaction. A missing acknowledgement
      // remains uncertain and is reconciled by the receiver's original key.
      await withinPgDeadline(() => client.end(), AbortSignal.timeout(deadlineMs));
    }
  };
}
