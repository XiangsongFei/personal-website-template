'use client';
import { useState } from 'react';
import {
  dimensions,
  terms,
  labels,
  valid,
  type Criteria,
  type Dimension,
} from '../../../lib/matching/model';
import { parseRequirements, type Mode } from '../../../lib/matching/parser';
import { useText } from '../talent/shared';

export function Editor({
  value,
  change,
  onPending,
}: {
  value: Criteria;
  onPending: (blocked: boolean) => void;
  change: (next: Criteria) => void;
}) {
  const t = useText();
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<Mode>('rules');
  const [parsed, setParsed] = useState<boolean>();
  const [error, setError] = useState(false);
  const example = t(
    '寻找上海的全职前端工程师，熟悉 React 和 SQL，至少 3 年工作经验',
    'Looking for a full-time frontend engineer in Shanghai with React and SQL, 3 years of experience',
  );
  function toggle(k: Dimension, c: string) {
    const chosen = value[k].includes(c);
    if (!chosen && value[k].length >= 10) {
      setError(true);
      return;
    }
    setError(false);
    change({
      ...value,
      [k]: chosen ? value[k].filter((x) => x !== c) : [...value[k], c],
    });
  }
  return (
    <>
      <div className="match-prompt">
        <label htmlFor="requirement">
          {t('描述岗位要求', 'Describe the role')}
        </label>
        <textarea
          id="requirement"
          value={prompt}
          maxLength={500}
          rows={3}
          placeholder={example}
          onChange={(e) => {
            setPrompt(e.target.value);
            onPending(!!e.target.value.trim());
            setParsed(undefined);
          }}
        />
        <p>
          {t(
            '只填写工作要求。原句仅在本页处理，不会保存或发送。',
            'Enter job requirements only. This sentence stays in this tab.',
          )}
        </p>
        <div className="s8-row">
          <select
            aria-label={t('解析方式', 'Parser')}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Mode);
              onPending(!!prompt.trim());
              setParsed(undefined);
            }}
          >
            <option value="rules">{t('双语规则', 'Bilingual rules')}</option>
            <option value="mock">
              {t('模拟 AI · 本地同义词', 'Mock AI · local aliases')}
            </option>
          </select>
          <button
            onClick={() => {
              setPrompt(example);
              onPending(true);
              setParsed(undefined);
            }}
          >
            {t('填入示例', 'Use example')}
          </button>
          <button
            data-action="parse"
            disabled={!prompt.trim()}
            onClick={() => {
              const next = parseRequirements(prompt, mode);
              setParsed(Boolean(next));
              onPending(!next);
              if (next) {
                setError(false);
                change(next);
              }
            }}
          >
            {t('解析到下方条件', 'Fill editable criteria')}
          </button>
        </div>
        {prompt.trim() && parsed !== true && (
          <p>
            {t(
              '下方为原有条件。请先解析，或',
              'Existing criteria are shown below. Parse first or ',
            )}
            <button
              type="button"
              onClick={() => {
                setPrompt('');
                setParsed(undefined);
                onPending(false);
              }}
            >
              {t('清空输入并使用手工条件', 'Clear input and edit manually')}
            </button>
          </p>
        )}
        {parsed !== undefined && (
          <p role="status" className={parsed ? '' : 's8-warn'}>
            {parsed
              ? t(
                  '请逐项核对。尚未保存或检索。',
                  'Review each field. Nothing saved or searched.',
                )
              : t(
                  '包含不支持或混合的逻辑，原有条件未变。请仅描述岗位、技能、工作地点、类型和经验。',
                  'Unsupported or mixed logic. Existing criteria unchanged. Use only roles, skills, preferred work locations, work type and experience.',
                )}
          </p>
        )}
      </div>
      {dimensions.map((k) => (
        <fieldset key={k} className="match-choices">
          <legend>{t(labels[k][0], labels[k][1])}</legend>
          {k === 'skills' && (
            <label className="skill-mode">
              {t('技能逻辑', 'Skill logic')}
              <select
                data-logic
                value={value.skillMode ?? 'all'}
                onChange={(e) =>
                  change({
                    ...value,
                    skillMode: e.target.value === 'any' ? 'any' : 'all',
                  })
                }
              >
                <option value="all">{t('全部满足 · AND', 'All · AND')}</option>
                <option value="any">{t('任一满足 · OR', 'Any · OR')}</option>
              </select>
            </label>
          )}
          {Object.entries(terms[k]).map(([code, names]) => (
            <button
              key={code}
              type="button"
              data-term={k + '-' + code}
              aria-pressed={value[k].includes(code)}
              onClick={() => toggle(k, code)}
            >
              {t(names[0], names[1])}
            </button>
          ))}
        </fieldset>
      ))}
      <label>
        {t(
          '相关经验参考年限（选填）',
          'Years of relevant experience (optional)',
        )}
        <input
          id="match-years"
          type="number"
          min={0}
          max={30}
          step={1}
          value={value.years ?? ''}
          onChange={(e) =>
            change({
              ...value,
              years: e.target.value === '' ? null : Number(e.target.value),
            })
          }
        />
      </label>
      {error && (
        <p role="alert">
          {t('每组最多十项。', 'Select at most ten per group.')}
        </p>
      )}
      {!valid(value) && (
        <p>
          {t(
            '至少选择一个岗位或技能。年限可留空，或填写 0 到 30 的整数。',
            'Choose a role or skill. Leave years empty or enter a whole number from 0 to 30.',
          )}
        </p>
      )}
    </>
  );
}
