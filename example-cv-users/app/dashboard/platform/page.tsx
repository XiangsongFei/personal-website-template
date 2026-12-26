import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Platform } from './workspace';
import '../talent/talent.css';
import './platform.css';
export default function PlatformPage() {
  const ctx = requestContext.getStore();
  if (!ctx?.platform || !ctx.user || !ctx.workspaceDraftScope) return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="platform">
        <Platform
          key={ctx.workspaceDraftScope}
          scope={ctx.workspaceDraftScope}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
