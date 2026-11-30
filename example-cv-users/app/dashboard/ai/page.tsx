import {DashboardShell} from '../../_components/dashboard';
import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {AiWorkspace} from '../../_components/ai-workspace';
import {requestContext} from '../../../lib/context';

export default function AiPage(){
  const ctx=requestContext.getStore();
  return <VerifiedWorkspace>{ctx?.user&&ctx.workspaceDraftScope?
    <DashboardShell section="ai" fileNavigation={ctx.privateAssets||ctx.fileExperience||ctx.pdfShareOwner}>
      <AiWorkspace key={ctx.workspaceDraftScope}/>
    </DashboardShell>:<section className="dashboard-unavailable"><h1>Example CV</h1></section>}</VerifiedWorkspace>;
}
