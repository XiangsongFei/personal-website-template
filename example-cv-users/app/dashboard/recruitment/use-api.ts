'use client';
import {initialWorkspaceRead} from './leave';
import { useEffect, useState, useRef } from 'react';
import { verifiedStaffReply, notifyStaffTabs } from './staff-sync';
import { feedback, useText } from '../talent/shared';
import { type Cmd, parseCommand } from '../../../lib/recruitment/contract';
async function request<T>(
  scope: string,
  cmd: Cmd,
  signal?: AbortSignal,
  profile = false,
): Promise<T> {
  if (!parseCommand(cmd)) throw Error('400');
  const response = await fetch('/api/recruitment', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(9000),
    headers: {
      'Content-Type': 'application/json',
      'X-Workspace-Draft-Scope': scope,
      ...(profile && cmd.op === 'modules' ? { 'X-Career-Panel': 'profile' } : {}),
    },
    body: JSON.stringify(cmd),
  });
  if (!response.ok) {
    await response.arrayBuffer();
    throw Error(String(response.status));
  }
  return response.json();
}
export function readMyComparison(scope:string, spec:unknown, signal:AbortSignal){
  return request<{current:unknown}>(scope,{op:'compare',spec},signal);
}

export function readModules(scope: string, signal: AbortSignal) {
  return request<unknown>(scope, { op: 'modules' }, signal);
}

export function useMutation(
  scope: string,
  staffDuty?: 'review' | 'operations',
  enterprise = false,
) {
  const t = useText(),
    lock = useRef(false);
  // Never persist a command or its approval. Recovery is a scoped read only.
  // A staff receipt must never be confused with a personal action or another duty.
  const slot = staffDuty
    ? 'staff:unconfirmed:' + staffDuty + ':' + scope
    : (enterprise ? 'enterprise:unconfirmed:' : 'careers:unconfirmed:') + scope;
  const [storageFailed, storageError] = useState(false);
  const remember = (id: string) => {
    try {
      if (id) window.sessionStorage.setItem(slot, id);
      else window.sessionStorage.removeItem(slot);
    } catch {
      storageError(true);
    }
  };
  const [operation, setOperation] = useState<Cmd['op']>();
  // A lost response is tied to its own unsaved editor only. Never persist
  // the organization, job or command in browser storage.
  const submittedEditor = useRef('');
  const [reconciledTask, taskChecked] = useState('');
  const [contactRef, setContactRef] = useState('');
  const [wake, recheck] = useState(0);
  const [paused, pause] = useState(false);
  useEffect(() => {
    if (paused) return;
    let timer: ReturnType<typeof setTimeout>;
    function active() {
      clearTimeout(timer);
      timer = setTimeout(() => pause(true), 120000);
    }
    active();
    document.addEventListener('keydown', active);
    document.addEventListener('pointerdown', active);
    document.addEventListener('wheel', active, { passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', active);
      document.removeEventListener('pointerdown', active);
      document.removeEventListener('wheel', active);
    };
  }, [paused]);
  const [version, change] = useState(0),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [pending, hold] = useState(() => {
      if (typeof window === 'undefined') return '';
      try {
        const previous = window.sessionStorage.getItem(slot);
        return previous &&
          /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(previous)
          ? previous
          : '';
      } catch {
        return 'storage-unavailable';
      }
    });
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    if (paused || lock.current || (pending && cmd.op !== 'receipt')) return;
    const id = cmd.op === 'receipt' ? pending : crypto.randomUUID();
    lock.current = true;
    setBusy(true);
    setOperation(cmd.op);
    if (cmd.op === 'newTask') submittedEditor.current = cmd.org + '/' + cmd.job;
    remember(id);
    setResult('');
    setContactRef('');
    try {
      const response = await request<T>(scope, { ...cmd, request: id });
      if (staffDuty && !verifiedStaffReply(staffDuty, cmd, response))
        throw new Error('unconfirmed');
      const receipt = response as {
        operation?: string;
        id?: string;
        intent?: string;
      };
      if (cmd.op === 'receipt' && receipt.operation === 'newTask')
        taskChecked(submittedEditor.current);
      if (cmd.op === 'propose' || cmd.op === 'execute')
        setContactRef(
          (cmd.op === 'propose' ? receipt.id : receipt.intent)?.slice(0, 8) ??
            '',
        );
      if (staffDuty) notifyStaffTabs();
      setResult(cmd.op === 'receipt' ? 'recorded' : 'saved');
      remember('');
      hold('');
      return response;
    } catch (e) {
      const reason = (e as Error).message;
      if (
        cmd.op === 'receipt' ||
        !['401', '403', '400', '404', '409', '429'].includes(reason)
      )
        hold(id);
      else remember('');
      setResult(reason);
    } finally {
      lock.current = false;
      setBusy(false);
      change((n) => n + 1);
    }
  }
  function capacityHelp() {
    switch (operation) {
      case 'report':
        return t(
          '过去 24 小时的工单已达上限。请稍后再提交。',
          'Support limit for the last 24 hours reached. Try again later.',
        );
      case 'newTask':
        return t(
          '当前无法新建任务。请联系所有者核对企业额度、有效期及任务总数。',
          'Cannot create another task. Ask the owner to check the team allocation, expiry and task count.',
        );
      case 'activate':
      case 'resumeTask':
        return t(
          '请先核对企业额度和活动任务名额，可先暂停其他任务。',
          'Check the team allocation and active slots. Pause another task if necessary.',
        );
      case 'propose':
        return t(
          '联系冷却或当日频率限制。至少间隔十分钟，额度按过去 24 小时计算。',
          'Contact is cooling down or rate limited. Wait at least ten minutes. Limits cover the last 24 hours.',
        );
      case 'arm':
      case 'execute':
        return t(
          '请核对企业额度、活动任务名额与联系频率。不要重复确认。',
          'Check the allocation, task slots and contact frequency. Do not repeat the confirmation.',
        );
      default:
        return t(
          '额度或频率受限，请稍后重试。',
          'Capacity or frequency limit reached. Try later.',
        );
    }
  }
  const message = busy
    ? t('正在核对…', 'Checking…')
    : result === 'saved'
      ? staffDuty
        ? staffSuccess(operation, t)
        : t('已保存', 'Saved')
      : result === 'recorded'
        ? t(
            '已找到原操作记录，请核对最新状态。',
            'Operation recorded. Check current state.',
          )
        : result === '429'
          ? capacityHelp()
          : result === '409' && operation === 'propose'
            ? t(
                '操作冲突。请先核对联系记录和待回应意向。',
                'Request conflict. Check the history and any pending request.',
              )
            : result === '409' && operation === 'arm'
              ? t(
                  '请检查岗位版本与待回应意向，重新核对后继续。',
                  'Review the job revision and pending requests before continuing.',
                )
              : result === '409'
                ? t(
                    '状态或版本已变更。请先核对最新内容。',
                    'State or revision changed. Review current data.',
                  )
                : result
                  ? feedback(new Error(result), t)
                  : '';
  return {
    scope,
    version,
    paused,
    wake,
    resume: () => {
      change((n) => n + 1);
      recheck((n) => n + 1);
      pause(false);
    },
    run,
    busy,
    message,
    failure:
      result && result !== 'saved' && result !== 'recorded' ? result : '',
    contactRef,
    replySaved: result === 'saved' && operation === 'reply' && !pending && !busy,
    reconciledTask,
    acknowledgeTask: () => taskChecked(''),
    pending,
    storageFailed,
    clear: () => {
      submittedEditor.current = '';
      taskChecked('');
      setContactRef('');
      remember('');
      hold('');
      setResult('');
    },
  };
}
function staffSuccess(
  op: Cmd['op'] | undefined,
  t: ReturnType<typeof useText>,
) {
  switch (op) {
    case 'approve':
      return t('企业认证已通过。', 'Organization verified.');
    case 'reject':
      return t(
        '申请已驳回，原因已记录。',
        'Application rejected with the reason recorded.',
      );
    case 'resolve':
      return t('工单状态已更新。', 'Case status updated.');
    case 'releaseHold':
      return t('招聘限制已解除。', 'Recruiting restriction lifted.');
    default:
      return t('招聘限制已生效。', 'Recruiting restriction applied.');
  }
}

export type API = ReturnType<typeof useMutation> & {
  staff?: { epoch: number; deny: (error: Error) => void };
};
export function isTransientReadError(error: Error) {
  return ['offline', '429', '500', '502', '503', '504'].includes(error.message)
    || ['TypeError', 'AbortError', 'TimeoutError'].includes(error.name);
}

export function useRead<T>(
  { scope, version, paused, wake, staff }: API,
  cmd: Cmd | null,
  profile = false,
  pollPeriodically = true,
) {
  // Only editor context may stay mounted, under the same account and
  // organization. Search results and per-person evidence never use this path.
  const input = cmd ? JSON.stringify(cmd) : '';
  const deny = staff?.deny;
  const refresh = staff?.epoch;
  const context =
    !!cmd && ['modules', 'organizations', 'jobs', 'tasks'].includes(cmd.op);
  const key = JSON.stringify([
    scope,
    input,
    profile,
    context ? 0 : version,
    !context && paused,
  ]);
  const [result, set] = useState<{
    key: string;
    version: number;
    wake: number;
    data?: T;
    error?: Error;
  }>();
  if (result && result.key !== key) set(undefined);
  useEffect(() => {
    if (!input || paused) return;
    let retryAt = 0,
      failures = 0;
    let controller: AbortController | undefined,
      live = true;
    function failed(error: Error) {
      if (deny && ['401', '403', '404'].includes(error.message)) deny(error);
      const transient = isTransientReadError(error);
      if (transient) {
        failures++;
        retryAt =
          Date.now() + Math.min(60000, 4500 * 2 ** Math.min(failures, 4));
      } else {
        retryAt = Infinity;
      }
      set((previous) => ({
        key,
        version,
        wake,
        error,
        data:
          context && transient && previous?.key === key
            ? previous.data
            : undefined,
      }));
    }
    let profileTimer: ReturnType<typeof setTimeout> | undefined;
    async function reload() {
      controller?.abort();
      if (document.hidden || !navigator.onLine) {
        failed(new Error('offline'));
        return;
      }
      const current = new AbortController();
      controller = current;
      try {
        const data = await request<T>(
          scope,
          JSON.parse(input),
          AbortSignal.any([current.signal, AbortSignal.timeout(profile ? 7000 : 3500)]),
          profile,
        );
        if (live && !current.signal.aborted) {
          failures = 0;
          retryAt = 0;
          set({ key, version, wake, data });
        }
      } catch (e) {
        if (live && !current.signal.aborted) failed(e as Error);
      } finally {
        // modules and self share one deadline. Start the next poll only
        // after both finish, and never re-arm a superseded read.
        if (profile && live && !current.signal.aborted && Number.isFinite(retryAt)) {
          profileTimer = setTimeout(() => void reload(), Math.max(4500, retryAt - Date.now()));
        }
      }
    }
    const cancelStart=initialWorkspaceRead(()=>void reload());
    function poll() {
      if (!document.hidden && navigator.onLine && Date.now() >= retryAt)
        void reload();
    }
    const timer = profile || !pollPeriodically ? undefined : setInterval(poll, 4500);
    // Online and visible can describe the same recovery. Only resume the
    // profile once per suspension, without delaying its two ordered reads.
    let suspended = document.hidden || !navigator.onLine;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    function lifecycle(event: Event) {
      clearTimeout(reconnect);
      if (event.type === 'offline' || document.hidden || !navigator.onLine) {
        clearTimeout(profileTimer);
        suspended = true;
        controller?.abort();
        failed(new Error('offline'));
        return;
      }
      if (profile) {
        if (!suspended) return;
        suspended = false;
        clearTimeout(profileTimer);
        failures = 0;
        retryAt = 0;
        void reload();
        return;
      }
      reconnect = setTimeout(() => {
        if (!live || document.hidden || !navigator.onLine) return;
        failures = 0;
        retryAt = 0;
        void reload();
      }, 100);
    }
    // StaffConsole owns page suspension and remounts after reconnection.
    if (!deny) {
      window.addEventListener('offline', lifecycle);
      window.addEventListener('online', lifecycle);
      document.addEventListener('visibilitychange', lifecycle);
    }
    return () => {
      live = false;
      cancelStart();
      controller?.abort();
      clearInterval(timer);
      clearTimeout(profileTimer);
      clearTimeout(reconnect);
      window.removeEventListener('offline', lifecycle);
      window.removeEventListener('online', lifecycle);
      document.removeEventListener('visibilitychange', lifecycle);
    };
  }, [key, input, scope, version, context, paused, wake, refresh, deny, profile, pollPeriodically]);
  // Keep unsaved editor state mounted under the existing disabled fieldsets.
  // Never surface old results after a pause, even for a single render.
  if (result?.key !== key) return { key, data: undefined, error: undefined };
  if (context && (paused || wake !== result.wake || (profile && version !== result.version))) {
    return { ...result, error: new Error('rechecking') };
  }
  return result;
}
