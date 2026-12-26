import { dimensions, terms, type Criterion } from '../matching/model.ts';
import { preferences, preferenceKeys } from './disclosure.ts';

export const filterKeys = [...dimensions, ...preferenceKeys] as const;
export type FilterKey = (typeof filterKeys)[number];
export const vocabulary = { ...terms, ...preferences };
export type Filters = Partial<Record<FilterKey, string[]>> & {
  min?: number;
  max?: number;
  keywords?: string[];
};
export const vocabularyFor = (
  key: FilterKey,
): Record<string, readonly [string, string, ...string[]]> => vocabulary[key];
export function keywordCodes(input: string) {
  const term = input
    .trim()
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!term) return [];
  return (['skills', 'roles'] as const).flatMap((k) =>
    Object.entries(vocabularyFor(k))
      .filter(([, words]) => words.some((w) => w.toLowerCase().includes(term)))
      .map(([code]) => k + ':' + code),
  );
}
const unique = (v: unknown, size: number): v is string[] =>
  Array.isArray(v) &&
  v.length <= size &&
  new Set(v).size === v.length &&
  v.every((s) => typeof s === 'string');
export function validOnly(value: unknown): value is Criterion[] {
  return (
    unique(value, 5) && value.every((v) => [...dimensions, 'years'].includes(v))
  );
}
export function validFilters(value: unknown): value is Filters {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const [key, v] of Object.entries(value)) {
    if (key === 'min' || key === 'max') {
      if (!Number.isInteger(v) || v < 0 || v > 30) return false;
    } else if (key === 'keywords') {
      if (
        !unique(v, 24) ||
        !v.length ||
        v.some((word) => {
          const [group, code, ...rest] = word.split(':');
          return (
            rest.length ||
            !code ||
            (group !== 'roles' && group !== 'skills') ||
            !Object.hasOwn(terms[group], code)
          );
        })
      )
        return false;
    } else if (
      !Object.hasOwn(vocabulary, key) ||
      !unique(v, 10) ||
      !v.length ||
      v.some((code) => !Object.hasOwn(vocabularyFor(key as FilterKey), code))
    )
      return false;
  }
  const { min = 0, max = 30 } = value as Filters;
  return min <= max;
}
