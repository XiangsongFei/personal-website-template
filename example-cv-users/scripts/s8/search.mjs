import { exact, deny, uuid } from '../../lib/business/protocol.mjs';
import { options, split, validYears } from '../../lib/talent/model.ts';
import { jsonSQL } from '../s5/postgres-repository.mjs';
const bad = () => deny('invalid', 400);
const literal = (x) => `(${jsonSQL(x)}#>>'{}')`;
export function query(cmd) {
  const where = [];
  const detail = cmd.action === 'detail';
  if (detail) {
    exact(cmd, ['action', 'id']);
    if (!uuid(cmd.id)) bad();
    where.push(`id=${literal(cmd.id)}::uuid`);
  } else {
    exact(cmd, ['action', 'filters', 'page']);
    const { filters, page } = cmd;
    if (
      cmd.action !== 'search' ||
      !Number.isInteger(page) ||
      page < 0 ||
      page > 1000 ||
      !filters ||
      filters.constructor !== Object ||
      !validYears(filters)
    )
      bad();
    for (const [key, raw] of Object.entries(filters)) {
      if (typeof raw !== 'string' || raw.length > 160 || raw.includes('\0'))
        bad();
      const value = raw.normalize('NFKC').trim().toLowerCase();
      if (!value) continue;
      if (key === 'min' || key === 'max') {
        if (!/^([0-9]|[1-6]\d|70)$/.test(value)) bad();
        where.push(
          `(fields->>'years')::int ${key === 'min' ? '>=' : '<='} ${Number(value)}`,
        );
      } else if (key === 'q') {
        const words = value.split(/\s+/);
        if (words.length > 8) bad();
        for (const word of words)
          where.push(`strpos(keywords,${literal(word)})>0`);
      } else {
        if (!Object.hasOwn(options, key)) bad();
        const terms = split(value);
        if (!terms.length || terms.length > 12) bad();
        where.push(
          `facets && ARRAY[${terms.map((x) => literal(key + ':' + x)).join(',')}]`,
        );
      }
    }
  }
  return `SELECT id,fields,contact,revision,updated FROM talent.projection
 ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
 ORDER BY updated DESC,id LIMIT ${detail ? 1 : 13} OFFSET ${detail ? 0 : cmd.page * 12}`;
}
export async function search(db, cmd) {
  const rows = JSON.parse(
    await db.sql(
      `BEGIN; SET LOCAL statement_timeout='4s'; SELECT coalesce(json_agg(r),'[]') FROM (${query(cmd)}) r; COMMIT;`,
      's8_search',
    ),
  );
  if (cmd.action === 'detail') return rows[0] ?? null;
  return { items: rows.slice(0, 12), more: rows.length > 12 };
}
