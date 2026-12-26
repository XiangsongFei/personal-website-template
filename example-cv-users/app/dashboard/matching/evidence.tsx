'use client';
import { explain, suggestions } from '../../../lib/matching/explain';
import {
  labels,
  terms,
  type Criteria,
  type Criterion,
} from '../../../lib/matching/model';
import { useText } from '../talent/shared';

export function Evidence({
  spec,
  facts,
  personal = false,
}: {
  spec: Criteria;
  facts: Criteria;
  personal?: boolean;
}) {
  const t = useText();
  const rows = explain(spec, facts);
  const skills = suggestions(rows);
  function words(k: Criterion, values: string[]) {
    if (k === 'years') return values.join('') + t(' 年', ' years');
    return values
      .map((v) => t(terms[k][v][0], terms[k][v][1]))
      .join(
        k === 'skills' && spec.skillMode === 'any' ? t(' 或 ', ' OR ') : ' / ',
      );
  }
  return (
    <>
      <ul className="match-evidence">
        {rows.map(({ state, criterion: k, requested, observed }, index) => (
          <li key={index} data-evidence={state}>
            <strong>
              {t(labels[k][0], labels[k][1])} · {words(k, requested)}
            </strong>
            <span>
              {state === 'listed'
                ? t('已符合', 'Confirmed')
                : state === 'unknown'
                  ? t('信息未知', 'Unknown')
                  : t('待人工核实', 'Check with person')}
            </span>
            <p>
              {state === 'listed'
                ? t('授权资料列出 ', 'Authorized entry · ') + words(k, observed)
                : state === 'unknown'
                  ? t(
                      '没有可用于此项对照的授权信息。',
                      'No comparable information was shared.',
                    )
                  : observed.length
                    ? t('已列出其他值，请核对 ', 'Review the stated value · ') +
                      words(k, observed)
                    : t(
                        '授权技能中未列出此项，不能据此判断能力。',
                        'This skill was not listed. No conclusion about ability follows.',
                      )}
            </p>
          </li>
        ))}
      </ul>
      {personal && skills.length > 0 && (
        <section className="s8-overview">
          <h3>{t('技能提示', 'Skill prompts')}</h3>
          <p>
            {t(
              '如有相关经历，可在个人草稿中补充实例，再自行决定是否展示。',
              'If relevant, add examples to your draft and decide whether to share them.',
            )}
          </p>
          <strong>{words('skills', skills)}</strong>
        </section>
      )}
    </>
  );
}
