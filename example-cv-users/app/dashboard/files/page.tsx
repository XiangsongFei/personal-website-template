import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {DashboardShell} from '../../_components/dashboard';
import {FilesWorkspace} from '../../_components/private-assets';
import {requestContext} from '../../../lib/context';

export default function FilesPage(){
  const ctx=requestContext.getStore();
  if(!ctx?.user)return <VerifiedWorkspace><section className="dashboard-unavailable"><h1>Example CV</h1></section></VerifiedWorkspace>;
  return <VerifiedWorkspace><DashboardShell section="files" fileNavigation={ctx.privateAssets||ctx.fileExperience||ctx.pdfShareOwner}>
    <FilesWorkspace scope={ctx.workspaceDraftScope} enabled={!!ctx.privateAssets} experience={!!ctx.fileExperience} share={!!ctx.pdfShareOwner}/>
  </DashboardShell></VerifiedWorkspace>;
}
