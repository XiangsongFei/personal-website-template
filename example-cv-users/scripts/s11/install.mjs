import { readFileSync } from 'node:fs';
import { jsonSQL } from '../s5/postgres-repository.mjs';
import { terms } from '../../lib/matching/model.ts';
export const sql = (file) =>
  "SET ecv.s11_target='offline-match';\n" +
  readFileSync(
    new URL('../../supabase/candidates/s11/' + file + '.sql', import.meta.url),
    'utf8',
  );
export async function schema(db) {
  await db.sql(sql('01-requirements'));
  const rows = Object.entries(terms).flatMap(([kind, items]) =>
    Object.entries(items).map(([code, words]) => ({
      kind,
      code,
      aliases: [
        ...new Set(
          words.map((x) => kind + ':' + x.normalize('NFKC').toLowerCase()),
        ),
      ],
    })),
  );
  await db.sql(
    `INSERT INTO matching.terms SELECT * FROM jsonb_to_recordset(${jsonSQL(rows)}) AS r(kind text,code text,aliases text[])`,
  );
}
