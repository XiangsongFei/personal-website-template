import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {requestContext} from '../../../lib/context';
import {AccountUnavailable} from '../../_components/account-ui';
import {ResumeEditor} from '../../_components/resume-editor';
import '../../editor.css';

export default async function EditorPage() {
  const ctx = requestContext.getStore();
  if (!ctx?.user) {
    return <VerifiedWorkspace><section className="dashboard-unavailable">
      <h1>Example CV</h1><AccountUnavailable failure={ctx?.failure}/>
    </section></VerifiedWorkspace>;
  }
  // The restored owner publication route uses the same qualified site read as
  // My website. No selection from URL parameters or an example site.
  const ownerPublication=ctx.textRehearsal==='owner'&&ctx.previewPanel==='publication';
  const site=ownerPublication?await ctx.readSite?.():undefined;
  const siteId=site?.state==='private'?site.siteId:site?.state==='ready'?site.sites[0]?.siteId:undefined;
  return <VerifiedWorkspace><ResumeEditor ownerPublication={ownerPublication?{
    siteId,history:!!ctx.committedPublicationHistory||!!ctx.historyRead&&!!ctx.historyPublication}:undefined} key={ctx.workspaceDraftScope} privateAssets={ctx.privateAssets} fileExperience={ctx.fileExperience}
    introductionEnabled={ctx.introduction} resumeTextEnabled={ctx.resumeText} initialPreview={ctx.previewPanel}
    fullPublication={ctx.fullPublication} publicationCandidate={ctx.publicationCandidate} publicationExample={ctx.publicationExample}/></VerifiedWorkspace>;
}
