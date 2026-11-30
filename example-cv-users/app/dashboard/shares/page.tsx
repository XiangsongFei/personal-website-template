import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {DashboardShell} from '../../_components/dashboard';
import {PdfShareOwner} from '../../_components/pdf-share-owner';
import {assetId} from '../../../lib/assets/contract';
import {requestContext} from '../../../lib/context';

export default async function SharesPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const ctx=requestContext.getStore();
  if(!ctx?.user||!ctx.workspaceDraftScope)return <VerifiedWorkspace><section className="dashboard-unavailable"><h1>Example CV</h1></section></VerifiedWorkspace>;
  const query=(await searchParams).asset;
  return <VerifiedWorkspace><DashboardShell section="shares" fileNavigation={ctx.privateAssets||ctx.fileExperience||ctx.pdfShareOwner}>
    <PdfShareOwner key={ctx.workspaceDraftScope} scope={ctx.workspaceDraftScope} example={!!ctx.fileExperience&&!ctx.pdfShareOwner}
      requestedAsset={query===undefined?undefined:assetId(query)?query:null}/>
  </DashboardShell></VerifiedWorkspace>;
}
