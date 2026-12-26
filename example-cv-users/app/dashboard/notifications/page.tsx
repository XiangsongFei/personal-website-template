import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Inbox } from './inbox';
import '../talent/talent.css';
import './inbox.css';

export default async function Notifications({
  searchParams,
}: {
  searchParams: Promise<{ org?: string }>;
}) {
  const ctx = requestContext.getStore();
  if (!ctx?.user || !ctx.notifications || !ctx.workspaceDraftScope) return null;
  const { org } = await searchParams;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="notifications">
        <Inbox
          key={ctx.workspaceDraftScope + ':' + (org ?? '')}
          scope={ctx.workspaceDraftScope}
          org={org}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
