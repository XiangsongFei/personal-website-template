import { AsyncLocalStorage } from 'node:async_hooks';
import type {SiteViewModel} from './site/model.ts';
export type PreviewPanel = 'preview'|'appearance'|'publication';

export const requestContext = new AsyncLocalStorage<{
    dashboard?: boolean;
    introduction?: boolean;
    resumeText?: boolean;
    draftMetadata?: boolean;
    privateAssets?: boolean;
    fileExperience?: boolean;
    pdfShareOwner?: boolean;
    pdfShareRecipient?: boolean;
    ai?: 'closed'|'example'|'mock';
    historyRead?: boolean;
    historyPublication?: boolean;
    publicationCandidate?: boolean;
    fullPublication?: boolean;
    historyExample?: boolean;
    previewPanel?: PreviewPanel;
    publicationExample?: boolean;
    readSite?: () => Promise<SiteViewModel>;
    workspaceDraftScope?: string;
    workspacePath?: string;
    accountWorkspace?: boolean;
    failure?: 'network' | 'limited' | 'unavailable';
    user?: {
        id: string;
        email: string;
    };
}>();
