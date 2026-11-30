import { AsyncLocalStorage } from 'node:async_hooks';
import type {SiteViewModel} from './site/model.ts';
export const requestContext = new AsyncLocalStorage<{
    dashboard?: boolean;
    introduction?: boolean;
    resumeText?: boolean;
    privateAssets?: boolean;
    fileExperience?: boolean;
    historyRead?: boolean;
    historyPublication?: boolean;
    publicationCandidate?: boolean;
    historyExample?: boolean;
    previewPanel?: 'preview'|'appearance';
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
