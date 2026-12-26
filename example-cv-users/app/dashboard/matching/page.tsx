import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Workspace } from './workspace';
import '../talent/talent.css';
import './matching.css';

export default async function MatchingPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string }>;
}) {
  const ctx = requestContext.getStore();
  if (!ctx?.user || !ctx.matching || !ctx.workspaceDraftScope) return null;
  const { org } = await searchParams;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="matching">
        <Workspace
          key={ctx.workspaceDraftScope + ':' + (org ?? '')}
          scope={ctx.workspaceDraftScope}
          initial={org ?? ''}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
