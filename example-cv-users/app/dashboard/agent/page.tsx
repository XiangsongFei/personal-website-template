import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Agent } from './workspace';
import '../talent/talent.css';
import '../matching/matching.css';
import './agent.css';
export default function AgentPage() {
  const ctx = requestContext.getStore();
  if (!ctx?.agent || !ctx.user || !ctx.workspaceDraftScope) return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="agent">
        <Agent key={ctx.workspaceDraftScope} scope={ctx.workspaceDraftScope} />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
