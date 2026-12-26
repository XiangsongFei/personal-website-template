'use client';
import { useEffect, useState } from 'react';
import { rpc, useText } from '../talent/shared';
import type { Inbox } from '../../../lib/notifications/model';
export function InboxLink({ scope }: { scope: string }) {
  const t = useText();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let active = true,
      seq = 0;
    async function check() {
      const n = ++seq;
      if (document.hidden) {
        setCount(null);
        return;
      }
      try {
        const data = await rpc<Inbox>(scope, {
          action: 'notifications',
          payload: { action: 'mail', page: 0 },
        });
        if (active && seq === n) setCount(data.badges ? data.unread : 0);
      } catch {
        if (active && seq === n) setCount(null);
      }
    }
    void check();
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [scope]);
  return (
    <a data-inbox className="dashboard-action" href="/dashboard/notifications">
      {t('联系通知', 'Contact inbox')}
      {count === null ? ' · —' : count > 0 ? ' · ' + count : ''}
    </a>
  );
}
