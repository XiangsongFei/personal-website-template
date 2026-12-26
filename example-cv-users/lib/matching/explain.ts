import { dimensions, type Criteria, type Criterion } from './model.ts';

export type Evidence = {
  criterion: Criterion;
  state: 'listed' | 'unknown' | 'check';
  requested: string[];
  observed: string[];
};
// Deterministic evidence only. No weights, score, protected or inferred attributes.
export function explain(request: Criteria, authorized: Criteria) {
  const rows: Evidence[] = [];
  for (const key of dimensions) {
    const observed = authorized[key];
    if (!request[key].length) continue;
    if (key === 'skills' && request.skillMode !== 'any') {
      for (const skill of request.skills)
        rows.push({
          criterion: key,
          requested: [skill],
          observed: observed.includes(skill) ? [skill] : [],
          state: observed.includes(skill)
            ? 'listed'
            : observed.length
              ? 'check'
              : 'unknown',
        });
    } else {
      const shared = request[key].filter((c) => observed.includes(c));
      rows.push({
        criterion: key,
        requested: request[key],
        observed: shared.length ? shared : observed,
        state: shared.length ? 'listed' : observed.length ? 'check' : 'unknown',
      });
    }
  }
  if (request.years !== null)
    rows.push({
      criterion: 'years',
      requested: [String(request.years)],
      observed: authorized.years === null ? [] : [String(authorized.years)],
      state:
        authorized.years === null
          ? 'unknown'
          : authorized.years >= request.years
            ? 'listed'
            : 'check',
    });
  return rows;
}
export const suggestions = (rows: Evidence[]) =>
  rows
    .filter((r) => r.criterion === 'skills' && r.state !== 'listed')
    .flatMap((r) => r.requested);
