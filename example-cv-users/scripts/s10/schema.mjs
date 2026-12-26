import { readFileSync } from 'node:fs';
export function candidate(file) {
  return (
    "SET ecv.s10_target='inbox-fixture';\n" +
    readFileSync(
      new URL('../../supabase/candidates/s10/' + file, import.meta.url),
      'utf8',
    )
  );
}
export const schema = candidate('01-inbox.sql');
