import type {ReactNode} from 'react';
import {requestContext} from '../../lib/context';
import {WorkspaceDraftScope} from './workspace-draft';

export function VerifiedWorkspace({children}: {children: ReactNode}) {
  const ctx = requestContext.getStore();
  return <WorkspaceDraftScope scope={ctx?.workspaceDraftScope} path={ctx?.workspacePath}
    unavailable={!!ctx?.failure} verifyFileSession={ctx?.dashboard&&ctx.fileExperience}
    ownerQualificationActivity={ctx?.ownerQualificationActivity} textRecovery={ctx?.textRecovery}
    aiMode={ctx?.ai}
    shareNavigation={!!ctx?.workspaceDraftScope&&!!(ctx.pdfShareOwner||ctx.fileExperience)}
    previewCapabilities={{recruitment:!!(ctx?.user && ctx.workspaceDraftScope && ctx.recruitment?.length),
      talent:ctx?.talent,textRehearsal:ctx?.textRehearsal,productText:ctx?.productText,introduction:ctx?.introduction,text:ctx?.resumeText,draftMetadata:ctx?.draftMetadata,
      privateAssets:ctx?.privateAssets,fileExperience:ctx?.fileExperience}}>{children}</WorkspaceDraftScope>;
}
