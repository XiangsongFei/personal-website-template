import {
  dimensions,
  empty,
  terms,
  valid,
  type Criteria,
  type Dimension,
} from './model.ts';

export type Mode = 'rules' | 'mock';
type Token = { word: string; field?: Dimension; code?: string };
const glue = [
  'looking for',
  'we need',
  'we are hiring',
  'hiring',
  'at least',
  'with',
  'using',
  'proficient in',
  'skilled in',
  'based in',
  'and',
  'or',
  'in',
  'a',
  'an',
  'skills',
  'experience',
  'role',
  'location',
  'preferred',
  'work',
  'requires',
  'including',
  '希望招聘',
  '招聘',
  '寻找',
  '需要',
  '一位',
  '一名',
  '要求',
  '工作地点',
  '工作地',
  '意向城市',
  '岗位',
  '职位',
  '技能',
  '经验',
  '至少',
  '以上',
  '熟悉',
  '熟练掌握',
  '熟练使用',
  '具备',
  '掌握',
  '优先',
  '位于',
  '在',
  '的',
  '以及',
  '并且',
  '并',
  '有',
  '和',
  '与',
  '或',
  '等',
  '会',
  '使用',
  '相关',
  '年限',
];
function vocabulary(mode: Mode) {
  const words: Token[] = glue.map((word) => ({ word }));
  for (const field of dimensions)
    for (const [code, names] of Object.entries(terms[field])) {
      for (const name of names.slice(0, mode === 'mock' ? undefined : 2))
        words.push({ word: name.toLowerCase(), field, code });
    }
  if (mode === 'mock')
    words.push(
      { word: '前端开发', field: 'roles', code: 'frontend' },
      { word: 'web developer', field: 'roles', code: 'frontend' },
      { word: '后台开发', field: 'roles', code: 'backend' },
      { word: 'data analytics', field: 'skills', code: 'analysis' },
    );
  return words.sort((a, b) => b.word.length - a.word.length);
}
// Local deterministic parser. An unrecognized fragment invalidates the entire proposal.
// The prompt is never sent to the service or retained in a job.
export function parseRequirements(
  input: string,
  mode: Mode = 'rules',
): Criteria | null {
  if (
    typeof input !== 'string' ||
    !input.trim() ||
    input.length > 500 ||
    !['rules', 'mock'].includes(mode)
  )
    return null;
  const words = vocabulary(mode);
  let rest = input.normalize('NFKC').toLowerCase().trim();
  const result = empty();
  while (rest) {
    const sep = /^[\s,、;。.:/，&]+/u.exec(rest);
    if (sep) {
      rest = rest.slice(sep[0].length);
      continue;
    }
    const year =
      /^(\d{1,2})\s*\+?\s*(?:年(?:以上)?(?:相关)?(?:工作|开发)?经验|years?\s+(?:of\s+)?(?:relevant\s+)?(?:work\s+)?experience\b)/u.exec(
        rest,
      );
    if (year) {
      if (result.years !== null || Number(year[1]) > 30) return null;
      result.years = Number(year[1]);
      rest = rest.slice(year[0].length);
      continue;
    }
    const token = words.find(
      ({ word }) =>
        rest.startsWith(word) &&
        !(/[a-z]$/.test(word) && /[a-z0-9]/.test(rest[word.length] ?? '')),
    );
    if (!token) return null;
    const { field, code, word } = token;
    if (field && code && !result[field].includes(code)) {
      if (!(
        code === 'engineer' &&
        result.roles.some((x) => ['frontend', 'backend'].includes(x))
      ))
        result[field].push(code);
    }
    rest = rest.slice(word.length);
  }
  return valid(result) ? result : null;
}
