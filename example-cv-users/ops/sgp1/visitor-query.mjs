const target = 'makwjnbubmrmopjhzror';
const directHost = 'db.' + target + '.supabase.co';
const sessionPooler = /^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/;
const readRoles = new Set(['ecv_owner_projection_login', 'ecv_owner_pdf_recipient_login']);
const deadlineMs = 2500;
const identitySql = `SELECT current_database()='postgres'
  AND session_user=$1::name AND current_user=session_user
  AND pg_catalog.current_setting('transaction_read_only')='on' AS authorized,
  pg_catalog.set_config('search_path','pg_catalog',true),
  pg_catalog.set_config('statement_timeout','2000',true),
  pg_catalog.set_config('lock_timeout','1000',true)`;

async function within(operation, signal) {
  signal.throwIfAborted();
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([operation(), stopped]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// Only the in-process receiver supplies SQL. Every call gets its own verified
// session and read-only transaction, including the post-read revocation check.
export function createVisitorQuery({ Client, host, role, ca, password }) {
  const pooled = typeof host === 'string' && sessionPooler.test(host);
  if ((!pooled && host !== directHost) || !readRoles.has(role) || typeof Client !== 'function' ||
      typeof ca !== 'string' || !ca.trim() || typeof password !== 'string' || !password.length) {
    throw new Error('VISITOR_DATABASE_NOT_CONFIGURED');
  }
  const user = pooled ? role + '.' + target : role;

  return async function queryReadOnly(sql, values, requestSignal) {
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
    const query = (text, parameters) => within(() => client.query(text, parameters), signal);
    try {
      await within(() => client.connect(), signal);
      const begin = await query('BEGIN READ ONLY');
      if (begin.command !== 'BEGIN') throw new Error('VISITOR_DATABASE_TRANSACTION');
      const identity = await query(identitySql, [role]);
      if (identity.command !== 'SELECT' || identity.rows?.length !== 1 || identity.rows[0]?.authorized !== true) {
        throw new Error('VISITOR_DATABASE_IDENTITY');
      }
      const result = await query(sql, values);
      if (result.command !== 'SELECT' || !Array.isArray(result.rows)) throw new Error('VISITOR_DATABASE_RESULT');
      const commit = await query('COMMIT');
      if (commit.command !== 'COMMIT') throw new Error('VISITOR_DATABASE_TRANSACTION');
      signal.throwIfAborted();
      return result.rows;
    } finally {
      await within(() => client.end(), AbortSignal.timeout(deadlineMs));
    }
  };
}
