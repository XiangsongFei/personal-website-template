// Render only. No network, credentials or automatic installation. The V75
// installer stays unchanged until a separate review authorizes the delta.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TARGET } from '../../lib/config.ts';

const sql = name => readFileSync(new URL(
  '../../supabase/candidates/recruitment/' + name + '.sql', import.meta.url,
), 'utf8');
const hash = body => createHash('sha256').update(body).digest('hex');
const parts = sql('router').split('$run$');
const marker = " IF op='modules' THEN";
if (parts.length !== 3 || parts[1].split(marker).length !== 2)
  throw Error('Unexpected V75 router structure');
const original = parts[1].replace('__EVENT_CONTRACT__', () => sql('event-contract'));
const proposed = original.replace(marker, () => sql('member-access') + marker);

export function memberAccess(direction) {
  if (!['apply','revert'].includes(direction)) throw Error('Invalid direction');
  const [before, after] = direction === 'apply' ? [original, proposed] : [proposed, original];
  return sql('member-transition')
    .replaceAll('__PROJECT__', TARGET)
    .replaceAll('__DIRECTION__', direction)
    .replaceAll('__BEFORE__', hash(before))
    .replaceAll('__AFTER__', hash(after))
    .replace('-- @replace-router', () =>
      parts[0].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION') +
      '$run$' + after + '$run$;');
}
