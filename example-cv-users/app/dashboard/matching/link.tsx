'use client';
import { useText } from '../talent/shared';
export function CompareLink() {
  const t = useText();
  return (
    <a href="/dashboard/matching" className="dashboard-action">
      {t('我的岗位对照', 'My job comparison')} →
    </a>
  );
}
