import { AsyncLocalStorage } from 'node:async_hooks';
import type {AiAccessMode} from './ai/contract.ts';
import type {SiteViewModel} from './site/model.ts';
export type PreviewPanel = 'preview'|'saved'|'appearance'|'publication';

export const requestContext = new AsyncLocalStorage<{
    dashboard?: boolean;
    productText?: boolean;
    introduction?: boolean;
    resumeText?: boolean;
    draftMetadata?: boolean;
    privateAssets?: boolean;
    fileExperience?: boolean;
    pdfShareOwner?: boolean;
    pdfShareRecipient?: boolean;
    ai?: AiAccessMode;
    historyRead?: boolean;
    ownerFileHistory?: boolean;
    privateTextHistory?: boolean;
    historyPublication?: boolean;
    committedPublicationHistory?: boolean;
    publicationCandidate?: boolean;
    textRehearsal?: false|'memory'|'postgres'|'managed'|'owner';
    fullPublication?: boolean;
    historyExample?: boolean;
    previewPanel?: PreviewPanel;
    publicationExample?: boolean;
    readSite?: () => Promise<SiteViewModel>;
    workspaceDraftScope?: string;
    ownerQualificationActivity?: boolean;
    textRecovery?: boolean;
    workspacePath?: string;
    accountWorkspace?: boolean;
    failure?: 'network' | 'limited' | 'unavailable';
    user?: {
        id: string;
        email: string;
    };
}>();
