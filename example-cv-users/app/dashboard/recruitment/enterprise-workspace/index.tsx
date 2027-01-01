'use client';
import {ExhibitArt} from '../../enterprise/exhibit-art';
import {PreviewTarget} from '../company';
import {EnterprisePreview} from './preview';
import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import {DashboardIcon as Icon} from '../../../_components/workspace-frame';
import {remember,selection} from './selection';
import {WorkspaceHeader} from '../../../_components/workspace-frame';
import {RailTarget} from './rail';
import {sendAccountAction} from '../../../../lib/account/client';
import {leaveWorkspace} from '../../../_components/workspace-draft';
import {LocationLabel,MobileRail,TrialHome} from './trial-home';
import { AssistantRequirements } from './guidance';
import { watchAccountSession } from '../../../../lib/account/session-change';
import type { Cmd } from '../../../../lib/recruitment/contract';
import { useUiLocale } from '../../../_components/ui-locale';
import { useText, feedback } from '../../talent/shared';
import { type API, useMutation, useRead } from '../use-api';
import { roles, validTeams, type Organization, discard } from './model';
import { Entry } from './organization';
import { Workspace } from './workspace';
import './enterprise.css';

export type TestRoom = {mode?:string;role?:string;virtualPublisher?:boolean;org:string;name:string;state:string;version:number;synthetic:true;certified:false;
  jobs?:{id:string;revision:number;title:string}[];card?:{id:string;revision:number;contact:boolean}};
export type EnterpriseProps = { scope: string; enabled: number[]; preview?: boolean };
export function EnterpriseWorkspace({ scope, enabled, preview=false, art=false }: EnterpriseProps & {art?:boolean}) {
  const t = useText(),
    { locale, setLocale } = useUiLocale();
  const [rail,mount]=useState<HTMLDivElement|null>(null);
  const [mobile,mountMobile]=useState<HTMLElement|null>(null);
  const [tools,placeTools]=useState<HTMLDivElement|null>(null);
  const [crumb,mountCrumb]=useState<HTMLSpanElement|null>(null);
  const [open,menu]=useState(false);
  const actions=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{
      if(actions.current&&event.target instanceof Node&&!actions.current.contains(event.target))actions.current.open=false;
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        if(actions.current?.open){actions.current.open=false;actions.current.querySelector('summary')?.focus();}
        menu(false);
      }
    };
    const follow=(event:MouseEvent)=>{
      if(event.target instanceof Element&&event.target.closest('a,button'))menu(false);
    };
    mobile?.addEventListener('click',follow);
    window.addEventListener('pointerdown',outside);
    window.addEventListener('keydown',escape);
    return ()=>{
      mobile?.removeEventListener('click',follow);
      window.removeEventListener('pointerdown',outside);
      window.removeEventListener('keydown',escape);
    };
  },[mobile]);
  const account='/account?workspace=enterprise&lang='+locale;
  const [generation, reset] = useState(0);
  const [closing,close]=useState(false);
  const [logoutError,showError]=useState(false);
  async function signOut(){
    if(closing||!discard(t))return;
    close(true);showError(false);
    try{
      const result=await sendAccountAction('logout',{});
      if(result.ok){
        remember(scope,null,0);
        leaveWorkspace();
        window.location.replace('/login?lang='+locale+'#enterprise');
      }else showError(true);
    }catch{showError(true);}
    finally{close(false);}
  }
  const [switched, stop] = useState(false);
  useEffect(() => watchAccountSession(() => {remember(scope,null,0);stop(true);}, true), [scope]);
  return (
    <EnterprisePreview.Provider value={preview}><main className="dashboard enterprise-shell">
      <div ref={mount} className="org-rail-host"/>
      <RailTarget.Provider value={rail}>
      <div className="dashboard-body">
        <WorkspaceHeader kind="enterprise">
          <div className="dashboard-header-location">
            <button type="button" className="dashboard-menu-toggle dashboard-action dashboard-action-icon"
              aria-label={open?t('关闭导航','Close navigation'):t('打开导航','Open navigation')}
              aria-controls="org-mobile-nav" aria-expanded={open} onClick={()=>menu(!open)}>
              <Icon kind={open?'close':'menu'}/>
            </button>
            <a className="dashboard-mobile-brand" href={'/dashboard/enterprise?lang='+locale} onClick={ev=>{if(!discard(t))ev.preventDefault()}}>EXAMPLE_CV</a>
            <span className="dashboard-breadcrumb">
              <span className="dashboard-breadcrumb-prefix">{t('工作台','Workspace')}<span aria-hidden="true"> / </span></span>
              <span className="org-location" ref={mountCrumb}/><span className="org-default">{t('企业概览','Overview')}</span>
            </span>
          </div>
          <div className="dashboard-header-actions">
            <div className="company-preview-target" ref={placeTools}/>
            <div className="ui-locale-switch" role="group" aria-label={t('界面语言','Interface language')}>
              <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale==='zh'} onClick={()=>setLocale('zh')}><span lang="zh">中文</span></button>
              <span aria-hidden="true">/</span>
              <button className="dashboard-action dashboard-action-text" type="button" aria-pressed={locale==='en'} onClick={()=>setLocale('en')}><span lang="en">English</span></button>
            </div>
            <details className="org-account" ref={actions}>
              <summary className="dashboard-action dashboard-action-icon dashboard-account-link" data-org-account>
                <Icon kind="account"/><span>{t('账户','Account')}</span>
              </summary>
              <div>
                <a href={account} onClick={ev=>{if(!discard(t))ev.preventDefault()}}>{preview?t('安全设置','Account security'):t('账户与退出','Account & sign out')}</a>
                {preview&&<button type="button" data-enterprise-logout disabled={closing} onClick={()=>void signOut()}>{t('退出登录','Sign out')}</button>}
              </div>
            </details>
          </div>
        </WorkspaceHeader>
        <nav aria-label={t('企业导航','Organization navigation')} className="dashboard-mobile-navigation" id="org-mobile-nav"
          ref={mountMobile} hidden={!open}/>
        <PreviewTarget.Provider value={tools}><MobileRail.Provider value={mobile}><LocationLabel.Provider value={crumb}>
        <div id="dashboard-main">
        {logoutError&&<p role="alert">{t('退出未确认，请重试。','Sign-out was not confirmed. Please retry.')}</p>}
        {art&&!switched&&scope&&enabled.includes(9)&&<ExhibitArt scope={scope}/>}

        {switched ? (
          <p role="alert">
            {t(
              '账号已变更，请重新进入企业工作台。',
              'Account changed. Reopen your enterprise workspace.',
            )} <a href={'/dashboard/enterprise?lang='+locale}>{t('重新进入','Reopen')}</a>
          </p>
        ) : !scope || !enabled.includes(9) ? (
          <p role="alert">
            {t('企业功能未开放。', 'Organization access is unavailable.')}
          </p>
        ) : (
          <Session
            key={JSON.stringify([scope, enabled, generation])}
            scope={scope}
            enabled={enabled}
            retry={() => reset((n) => n + 1)}
          />
        )}
      </div></LocationLabel.Provider></MobileRail.Provider></PreviewTarget.Provider>
      </div></RailTarget.Provider>
    </main></EnterprisePreview.Provider>
  );
}

function Session({
  scope,
  enabled,
  retry,
}: EnterpriseProps & { retry: () => void }) {
  const preview=useContext(EnterprisePreview);
  const [directoryVersion, reloadDirectory] = useState(0);
  const [editorVersion, closeRecordedEditor] = useState(0);
  const api = useMutation(scope, undefined, true),
    t = useText();
  const { data, error } = useRead<{ duty: string | null; stages: number[]; taskAccess?: boolean;testRoom?: TestRoom }>(
    api,
    { op: 'modules' },
  );
  const refresh = useEffectEvent(() => {
    if (
      !api.paused &&
      !api.busy &&
      !api.pending &&
      navigator.onLine &&
      !document.hidden
    )
      api.resume();
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const focus = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        refresh();
      }, 150);
    };
    window.addEventListener('focus', focus);
    return () => {
      window.removeEventListener('focus', focus);
      clearTimeout(timer);
    };
  }, []);
  const denied = ['401', '403', '404'].includes(api.failure);
  if (api.paused)
    return (
      <div role="status">
        {t('操作已暂停，内容已隐藏。', 'Inactive session. Content hidden.')}{' '}
        <button onClick={api.resume}>
          {t('重新核对权限', 'Recheck access')}
        </button>
      </div>
    );
  if (api.pending && denied)
    return (
      <div role="alert" className="enterprise-notice">
        <p>{t(
          '当前无法核实原操作，回执访问可能已受限。请检查账号和企业权限，勿重复提交。',
          'The original action could not be verified. Receipt access may be restricted. Check your account and team access. Do not resubmit.',
        )}</p>
        {api.failure === '401'
          ? <a href={preview?"/login#enterprise":"/login"}>{t('重新登录', 'Sign in again')}</a>
          : <button onClick={retry}>{t('重新检查', 'Recheck access')}</button>}
      </div>
    );
  if ((error && !data) || denied)
    return <Problem error={error ?? new Error(api.failure)} retry={retry} />;
  if (data === undefined)
    return (
      <><h1>{t('企业工作台','Organization workspace')}</h1><p role="status">
        {t('正在核对企业权限…', 'Checking organization access…')}
      </p></>
    );
  if (
    !data ||
    data.duty !== null ||
    !Array.isArray(data.stages) ||
    !data.stages.includes(9)
  )
    return <Problem error={new Error('403')} retry={retry} />;
  if(data.testRoom){
    const room=data.testRoom;
    if(error||!room.synthetic||room.certified!==false)return <Problem error={error??new Error('403')} retry={retry}/>;
    return <TrialHome key={room.org+':'+room.version} room={room} scope={scope}/>;
  }
  const stages = data.stages.filter((s) => enabled.includes(s));
  return (
    <div className="s8 matching careers enterprise-frame">
      <h1>{t('企业工作台', 'Organization workspace')}</h1>
      {error && <Problem error={error} retry={api.resume} />}
      <div hidden={!!error}>
        <div
          className="enterprise-feedback"
          role={api.failure && !api.pending ? 'alert' : 'status'}
        >
          {(!api.pending || api.busy) && api.message}
          {api.contactRef && (
            <span>
              {' '}
              · {t('回执', 'Reference')}{' '}
              <code data-contact-ref>{api.contactRef}</code>
            </span>
          )}
        </div>
        {api.storageFailed && (
          <p role="alert">
            {t(
              '无法保存本次核对编号，请先检查记录。',
              'Cannot store a reference. Check the history before retrying.',
            )}
          </p>
        )}
        {api.pending && (
          <div className="enterprise-notice" role="alert">
            <p>
              {api.pending === 'storage-unavailable'
                ? t(
                    '浏览器无法读取回执，请先检查原有记录。',
                    'Receipt storage is unavailable. Check existing records first.',
                  )
                : t(
                    '结果待核实，请先核对回执，勿重复提交。',
                    'Outcome unknown. Check the receipt before submitting again.',
                  )}
            </p>
            {api.pending !== 'storage-unavailable' && (
              <button
                className="s8-primary"
                disabled={api.busy}
                onClick={async () => {
                  const receipt = await api.run<{
                    recorded: boolean;
                    operation: string;
                  }>({ op: 'receipt' });
                  if (
                    receipt?.recorded &&
                    ['createOrg', 'editOrg', 'submitOrg'].includes(
                      receipt.operation,
                    )
                  )
                    reloadDirectory((n) => n + 1);
                  // Do not leave the old form enabled after a committed write.
                  // Reset only that workspace, not the organization picker.
                  if (
                    receipt?.recorded &&
                    ['saveJob', 'inviteMember'].includes(receipt.operation)
                  )
                    closeRecordedEditor((n) => n + 1);
                }}
              >
                {t('核对回执', 'Check receipt')}
              </button>
            )}
            <button
              disabled={api.busy}
              onClick={() => {
                api.clear();
                api.resume();
              }}
            >
              {t('关闭并重新读取', 'Close and reload')}
            </button>
          </div>
        )}
        <fieldset
          className="career-panel"
          aria-label={t('企业业务', 'Organization tools')}
          disabled={api.busy || !!api.pending || !!error}
          aria-busy={api.busy}
        >
          <Directory
            key={directoryVersion}
            memberRead={!error && data.taskAccess === true}
            editorVersion={editorVersion}
            api={api}
            stages={stages}
            retry={retry}
          />
        </fieldset>
      </div>
    </div>
  );
}
function Problem({ error, retry }: { error: Error; retry: () => void }) {
  const t = useText();
  const preview=useContext(EnterprisePreview);
  return (
    <div role="alert" className="enterprise-notice">
      <p>
        {error.message === 'offline'
          ? t(
              '网络或服务异常。恢复连接后自动核对，无需重复提交。',
              'Connection interrupted. Access will be checked again when you reconnect. Do not resubmit.',
            )
          : error.message === 'rechecking'
            ? t('正在核对企业权限…', 'Checking organization access…')
            : feedback(error, t)}
      </p>
      {error.message === '401' ? (
        <a href={preview?"/login#enterprise":"/login"}>{t('登录', 'Sign in')}</a>
      ) : (
        <button onClick={retry}>{t('重新检查', 'Retry')}</button>
      )}
    </div>
  );
}

function Directory({
  memberRead,
  editorVersion,
  api,
  stages,
  retry,
}: {
  memberRead: boolean;
  editorVersion: number;
  api: API;
  stages: number[];
  retry: () => void;
}) {
  const t = useText();
  const [initial]=useState(()=>selection(api.scope));
  const [page, go] = useState(initial.page),
    [id, pick] = useState<string | null>(initial.id);
  const [entry, chooseEntry] = useState<'create' | 'join'>();
  const [creating, expect] = useState<string>();
  const [lastRole, rememberRole] = useState<{ org: string; role: string }>();
  const [changedRole, notifyRole] = useState<string>();
  const [written, waitForRevision] = useState<{
    org: string;
    revision: number;
  }>();
  const { data, error } = useRead<Organization[]>(api, {
    op: 'organizations',
    page,
  });
  if (error && !data) return <Problem error={error} retry={retry} />;
  if (data === undefined)
    return <p role="status">{t('正在读取企业…', 'Loading organizations…')}</p>;
  if (!validTeams(data))
    return <Problem error={new Error('invalid')} retry={retry} />;
  const teams = data.filter((o, i) => i < 12 || o.org === id);
  const current = id ?? teams[0]?.org ?? '';
  // A background reorder must never switch a user's active company.
  if (id === null) pick(current);
  const team = teams.find((o) => o.org === current);
  if (team && (team.org !== lastRole?.org || team.role !== lastRole.role)) {
    notifyRole(team.org === lastRole?.org ? team.org : undefined);
    rememberRole({ org: team.org, role: team.role });
  }
  if (creating && team?.org === creating) expect(undefined);
  // useRead retains editor context during a refresh. After a successful
  // organization change, never let the retained revision authorize the next click.
  const reconciling =
    !!written && written.org === team?.org && team.revision < written.revision;
  if (written && !reconciling) waitForRevision(undefined);
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    if (reconciling) return;
    const response = await api.run<T>(cmd);
    if (
      response &&
      team &&
      cmd.org === team.org &&
      [
        'editOrg',
        'submitOrg',
        'disableOrg',
        'admit',
        'decline',
        'remove',
        'changeRole',
      ].includes(cmd.op)
    ) {
      waitForRevision({ org: team.org, revision: team.revision + 1 });
    }
    return response;
  }
  function change(next: string) {
    if (next === current || !discard(t)) return;
    api.clear();
    expect(undefined);
    notifyRole(undefined);
    const start = next === 'create' || next === 'join' ? next : undefined;
    chooseEntry(start);
    remember(api.scope,start?null:next,page);
    pick(start ? '' : next);
  }
  function move(delta: number) {
    if (!discard(t)) return;
    api.clear();
    expect(undefined);
    chooseEntry(undefined);
    remember(api.scope,null,0);
    go(page + delta);
    pick(null);
  }
  return (
    <>
      {error && <Problem error={error} retry={api.resume} />}
      {reconciling && !error && (
        <div role="status">
          {t('正在核对新版本…', 'Checking the saved revision…')}{' '}
          <button onClick={api.resume}>{t('重新读取', 'Reload')}</button>
        </div>
      )}
      <fieldset
        hidden={!!error || reconciling}
        disabled={!!error || reconciling}
      >
        {(data.length > 0 || page > 0 || !!current) && (
          <div className="enterprise-switch">
            <label>
              <span className="enterprise-sr">
                {t('当前企业与身份', 'Organization and role')}
              </span>
              <select
                data-team
                data-current-org={current}
                value={current ? 'current' : ''}
                onChange={(e) => change(e.target.value)}
              >
                {current && (
                  <option value="current" disabled>
                    {team?team.name+' · '+(team.role==='viewer'&&team.companyWritable?t('内容编辑','Content editor'):t(roles[team.role][0],roles[team.role][1])):t('切换企业或加入其他团队','Switch or join an organization')}
                  </option>
                )}
                {!current && (
                  <option value="" disabled>
                    {t('创建或加入企业', 'Create or join')}
                  </option>
                )}
                <option value="create">
                  {t('创建其他企业', 'Create another organization')}
                </option>
                <option value="join">
                  {t('加入其他企业', 'Join another organization')}
                </option>

                {teams.map((o) => (
                  <option key={o.org} value={o.org}>
                    {o.name} · {t(roles[o.role][0], roles[o.role][1])}
                  </option>
                ))}
              </select>
            </label>
            {page > 0 && (
              <button onClick={() => move(-1)}>
                {t('上一组', 'Previous group')}
              </button>
            )}
            {data.length > 12 && (
              <button onClick={() => move(1)}>
                {t('下一组', 'Next group')}
              </button>
            )}
          </div>
        )}
        {changedRole && changedRole === team?.org && (
          <p role="status">
            {t(
              '权限已变化，已清空旧任务详情。新角色只能查看授权范围内的任务。',
              'Your role changed. Previous task details were cleared. Only currently authorized tasks are available.',
            )}
          </p>
        )}
        {!current ? (
          <>
            <Entry
              key={entry}
              mode={entry}
              set={chooseEntry}
              api={api}
              created={(org) => {
                go(0);
                chooseEntry(undefined);
                expect(org);
                remember(api.scope,org,0);
                pick(org);
              }}
            />
            {!entry && stages.includes(12) && <AssistantRequirements />}
          </>
        ) : !team && current === creating ? (
          <p role="status">
            {t('正在读取已保存的草稿…', 'Loading the saved draft…')}{' '}
            <button onClick={api.resume}>{t('重新读取', 'Reload')}</button>
          </p>
        ) : !team ? (
          <p role="alert">
            {t(
              '当前企业访问已失效或位置有变，请重新选择。',
              'Access changed or the organization moved. Select again.',
            )}
          </p>
        ) : (
          <Workspace
            navigationReady={!error&&!reconciling}
            memberRead={memberRead}
            key={[
              editorVersion,
              team.org,
              team.role,
              team.state,team.companySite,team.companyWritable,team.companyPublish,
              stages.join(','),
            ].join(':')}
            page={page}
            team={team}
            api={{ ...api, run }}
            stages={stages}
          />
        )}
      </fieldset>
    </>
  );
}
