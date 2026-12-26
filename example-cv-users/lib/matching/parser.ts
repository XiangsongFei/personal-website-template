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
  'seeking',
  'a minimum of',
  'experience in',
  'developer',
  'developers',
  'development',
  '工作经验',
  '经验要求',
  '以上',
  '优先考虑',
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
  words.push(
    { word: 'data analyst', field: 'roles', code: 'analyst' },
    { word: 'front-end', field: 'roles', code: 'frontend' },
    { word: 'back-end', field: 'roles', code: 'backend' },
    { word: 'full time', field: 'type', code: 'full' },
    { word: 'part time', field: 'type', code: 'part' },
    { word: '前端开发工程师', field: 'roles', code: 'frontend' },
    { word: '后端开发工程师', field: 'roles', code: 'backend' },
  );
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
  let rest = input
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/数据分析实习生/g, '数据分析师 实习')
    .replace(/data analyst intern\b/g, 'analyst internship')
    .replace(/([一二两三四五六七八九十])(?=\s*年)/gu, (_, x: string) =>
      String('一二三四五六七八九十'.indexOf(x === '两' ? '二' : x) + 1),
    )
    .replace(/\s+/g, ' ');
  if (/[/|()]/.test(rest)) return null;
  const result = empty();
  let last: Dimension | 'years' | undefined, join: 'any' | 'all' | undefined;
  const joins: string[] = [];
  let count = 0;
  while (rest) {
    const sep = /^[\s,、;。.:，]+/u.exec(rest);
    if (sep) {
      if (join && sep[0].trim()) return null;
      rest = rest.slice(sep[0].length);
      continue;
    }
    const operator =
      /^(or\b|and\b|或者|或是|或|和|与|以及|并且|且|及|并|&)/u.exec(rest);
    if (operator) {
      if (!last || join) return null;
      join = ['or', '或者', '或是', '或'].includes(operator[0]) ? 'any' : 'all';
      rest = rest.slice(operator[0].length);
      continue;
    }
    const year =
      /^(\d{1,2})\s*\+?\s*(?:年(?:及以上|以上|起)?(?:的)?(?:相关)?(?:工作|开发|行业|项目)?经验|(?:years?|yrs?)['’]?\s+(?:of\s+)?(?:relevant\s+)?(?:work\s+|professional\s+)?experience\b)/u.exec(
        rest,
      );
    if (year) {
      if (join === 'any' || result.years !== null || Number(year[1]) > 30)
        return null;
      result.years = Number(year[1]);
      rest = rest.slice(year[0].length);
      last = 'years';
      join = undefined;
      continue;
    }
    const token = words.find(
      ({ word }) =>
        rest.startsWith(word) &&
        !(/[a-z]$/.test(word) && /[a-z0-9]/.test(rest[word.length] ?? '')),
    );
    if (!token) return null;
    const { field, code, word } = token;
    if (field && code) {
      if (join === 'any' && last !== field) return null;
      if (field === 'skills') {
        if (count++) joins.push(join ?? 'all');
      }
      if (
        !result[field].includes(code) &&
        !(
          code === 'engineer' &&
          result.roles.some((x) => ['frontend', 'backend'].includes(x))
        )
      )
        result[field].push(code);
      last = field;
      join = undefined;
    } else if (join === 'any') return null;
    rest = rest.slice(word.length);
  }
  if (join || new Set(joins).size > 1) return null;
  if (joins[0] === 'any') result.skillMode = 'any';
  return valid(result) ? result : null;
}
