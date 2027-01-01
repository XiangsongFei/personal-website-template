// Self comparison only. The caller supplies the current signed compare response.
import { empty, valid, terms } from './model.ts';
import { explain } from './explain.ts';

function check(ok) {
  if (!ok) throw new Error('Invalid or unauthorized comparison input');
}
function exact(row, keys) {
  check(row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).sort().join('|') === keys.split(' ').sort().join('|'));
}
function fact(field, value) {
  check(field === 'years'
    ? Number.isInteger(value) && value >= 0 && value <= 30
    : Object.hasOwn(terms, field) && typeof value === 'string' && Object.hasOwn(terms[field], value));
}
function label(field, value, en) {
  return field === 'years' ? String(value) : terms[field][value][Number(en)];
}

// The exact source is the structured, manually selected entry. Never infer
// modality from pasted prose or interpolate free text from a personal draft.
export function manual(kind, field, values, language = 'zh') {
  const en = language === 'en';
  check(en || language === 'zh');
  const forms = {
    unknown:['未说明','Unspecified'], required: ['必需', 'Required'], preferred: ['加分', 'Preferred'],
    optional: ['可选', 'Optional'], waived: ['不要求', 'Not required'],
    offered: ['岗位提供', 'Offered'],
  };
  check(Object.hasOwn(forms, kind) && Array.isArray(values) && values.length >= 1 &&
    values.length <= 10 && new Set(values).size === values.length);
  for (const value of values) fact(field, value);
  check((kind === 'offered') === ['roles', 'type', 'cities'].includes(field));
  check(field !== 'years' || values.length === 1);
  const text = values.map(v => label(field, v, en)).join(en ? ' OR ' : ' 或 ');
  const quote = forms[kind][Number(en)] + ' · ' + (field === 'years'
    ? (en ? 'at least ' + text + ' years' : '至少 ' + text + ' 年') : text);
  return { kind, field, values, language, quote };
}

export async function compareJobs(input, readMine) {
  exact(input, 'action authorizedFields preferences jobs');
  const { action, authorizedFields, preferences, jobs } = input;
  check(action === 'compare-my-selected-jobs' && Array.isArray(jobs) &&
    jobs.length >= 1 && jobs.length <= 10 && Array.isArray(authorizedFields) &&
    authorizedFields.length && new Set(authorizedFields).size === authorizedFields.length &&
    authorizedFields.every(k => Object.hasOwn(empty(), k)) && Array.isArray(preferences));
  const limits = new Map();
  for (const p of preferences) {
    exact(p, 'field only');
    check(['cities','type','roles'].includes(p.field) && !limits.has(p.field));
    fact(p.field, p.only);
    limits.set(p.field, p.only);
  }
  const requested = empty();
  const plans = jobs.map(job => {
    exact(job, 'source conditions');
    check(job.source === 'manual' && Array.isArray(job.conditions) &&
      job.conditions.length && job.conditions.length <= 30);
    return job.conditions.map(row => {
      exact(row, 'kind field values language quote');
      const c = manual(row.kind, row.field, [...row.values], row.language);
      check(c.quote === row.quote);
      if (['skills','roles'].includes(c.field) && !requested[c.field].length)
        requested[c.field] = [c.values[0]];
      return c;
    });
  });
  check(valid(requested));
  const fields = [...authorizedFields];
  const { current } = await readMine({ op: 'compare', spec: requested });
  if(!valid(current))throw Error('No authorized card or unauthorized comparison input');
  const mine = empty();
  for (const key of fields) mine[key] = current[key];
  return plans.map(conditions => conditions.map(({ field, kind, values, quote, language }, index) => {
    const pref = limits.get(field);
    const facts = pref ? { ...mine, [field]: [pref] } : mine;
    const spec = { ...empty(), [field]: field === 'years' ? values[0] : values, skillMode: 'any' };
    const [evidence] = explain(spec, facts);
    const explicit = pref !== undefined || kind === 'required' && field === 'years' && facts.years !== null;
    const status = kind === 'waived' ? 'not-required' : evidence.state === 'listed'
      ? 'confirmed' : explicit ? 'conflict' : 'verify';
    const own = field === 'years' ? (facts.years === null ? [] : [facts.years]) :
      (field === 'skills' ? evidence.observed.filter(v => values.includes(v)) : facts[field]);
    return { line: index + 1, kind, field, status, jobQuote: quote,
      basis: pref ? 'my-exclusive-preference' : 'my-authorized-card',
      myValues: kind === 'waived' ? [] : [...own],
      myQuotes: kind === 'waived' ? [] : own.map(v => label(field, v, language === 'en')) };
  }));
}
