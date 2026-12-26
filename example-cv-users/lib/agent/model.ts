import {
  dimensions,
  labels,
  terms,
  type Criteria,
  type Match,
} from '../matching/model.ts';
import { explain } from '../matching/explain.ts';
export type Lang = 'zh' | 'en';
export type Task = {
  id: string;
  goal: string;
  jd: string;
  jobRevision: number;
  revision: number;
  state: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'CANCELLED';
  spec: Criteria | null;
  events: number;
  history: { operation: string; revision: number; occurred: string }[];
  updated: string;
  progress: { id: string; state: string; created: string }[];
  proposal?: { id: string; text: string; expires: string; card: Match };
};
export type Stage = Pick<
  Task,
  'id' | 'goal' | 'revision' | 'state' | 'updated'
>;
export type Brief = { goal: string; spec: Criteria; locale: Lang };
export interface DraftProvider {
  describe(brief: Brief): string;
  invite(brief: Brief): string;
}
export function analysis(spec: Criteria, locale: Lang) {
  const i = locale === 'zh' ? 0 : 1;
  const parts = dimensions
    .filter((k) => spec[k].length)
    .map((k) => {
      const join =
        k === 'skills' && spec.skillMode !== 'any'
          ? i
            ? ' AND '
            : ' 且 '
          : i
            ? ' OR '
            : ' 或 ';
      return (
        labels[k][i] + ' · ' + spec[k].map((c) => terms[k][c][i]).join(join)
      );
    });
  if (spec.years !== null) parts.push(labels.years[i] + ' · ' + spec.years);
  return parts;
}
// This adapter has no transport, credentials, résumé text or action authority.
export const localProvider: DraftProvider = {
  describe({ goal, spec, locale }) {
    const zh = locale === 'zh';
    return [
      goal,
      zh
        ? '岗位职责与协作范围由招聘团队补充。'
        : 'The team should add responsibilities and collaboration details.',
      ...analysis(spec, locale),
      zh
        ? '面谈时核对实际项目；资料未列出不代表不具备相关能力。'
        : 'Discuss examples in person. Missing information does not imply lack of ability.',
    ].join('\n');
  },
  invite({ goal, locale }) {
    return locale === 'zh'
      ? '你好，想邀请你了解「' +
          goal +
          '」。如有兴趣，请在站内回应，也可以拒绝或忽略。'
      : 'Would you like to learn about “' +
          goal +
          '”? Reply in the app if interested. You may decline or ignore this invitation.';
  },
};
export function summarize(spec: Criteria, facts: Criteria, locale: Lang) {
  const rows = explain(spec, facts);
  const covered = rows.filter((r) => r.state === 'listed').length;
  return locale === 'zh'
    ? '授权信息中有 ' +
        covered +
        ' 项可核对，另有 ' +
        (rows.length - covered) +
        ' 项需要人工了解。'
    : covered +
        ' disclosed criteria align. Clarify ' +
        (rows.length - covered) +
        ' others manually.';
}
export const plan = [
  ['核对岗位与目标', 'Review goal and job'],
  ['编辑并确认 JD', 'Confirm job description'],
  ['人工检索与复核', 'Review authorized profiles'],
  ['逐条确认意向', 'Approve one proposal'],
  ['跟踪回应并汇总', 'Track replies and report'],
] as const;
export function totals(rows: Task['progress']) {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.state] = (counts[row.state] ?? 0) + 1;
  return counts;
}
