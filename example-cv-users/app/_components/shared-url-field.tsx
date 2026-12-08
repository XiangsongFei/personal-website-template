'use client';

import {useId, useRef} from 'react';
import type {FieldKey} from '../../lib/editor/bilingual-review';
import {safeHttpUrl, sharedUrlState} from '../../lib/editor/records';
import {RecordField} from './repeatable-editor';
import {useUiLocale} from './ui-locale';

export function SharedUrlField({identity,label,zh,en,onChange,matrix=false}: {
  identity: FieldKey; label: string; zh?: string; en?: string;
  onChange: (value: string) => void; matrix?: boolean;
}) {
  const {locale}=useUiLocale();
  const text=(cn:string,english:string)=>locale==='zh'?cn:english;
  const hint=useId();
  const control=useRef<HTMLDivElement>(null);
  const state=sharedUrlState(zh,en);
  function choose(value:string) {
    control.current?.querySelector('input')?.focus();
    onChange(value);
  }
  return <div className={matrix?'editor-shared-url editor-matrix-row editor-shared-url-matrix':'editor-shared-url'}>
    {matrix&&<span className="editor-matrix-label" aria-hidden="true">{label}</span>}
    <div className="editor-shared-url-control" ref={control}>
      <RecordField identity={identity} label={label} hideLabel={matrix} sharedTranslations type="url" maxLength={2048}
        value={state.value} describedBy={state.differs?hint:undefined} onChange={onChange}
        error={state.value.trim()&&!safeHttpUrl(state.value)?
          text('请输入不含账号或密码的完整 HTTP 或 HTTPS 链接。','Enter a full HTTP or HTTPS URL without credentials.'):undefined}/>
      {state.differs&&<div className="editor-shared-url-conflict">
        <p id={hint} className="editor-note">{text('当前两种语言的网址不同。输入或选择一个网址后，将同时更新两种语言。','The two languages currently have different URLs. Enter or choose one address to update both.')}</p>
        <dl>
          {(['zh','en'] as const).map(language=><div key={language}>
            <dt lang={language}>{language==='zh'?'中文':'English'}</dt>
            <dd>{state[language]||text('未填写','Blank')}
              {state[language].length<=2048&&safeHttpUrl(state[language])&&
                <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>choose(state[language])}>
                  {language==='zh'?text('统一为中文网址','Use Chinese URL for both'):text('统一为英文网址','Use English URL for both')}
                </button>}
            </dd>
          </div>)}
        </dl>
        <button type="button" className="dashboard-action dashboard-action-text" onClick={()=>choose('')}>
          {text('清空两种网址','Clear both URLs')}
        </button>
      </div>}
    </div>
  </div>;
}
