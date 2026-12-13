// A reviewed target must be compiled into a separate staging build. No request,
// Worker variable, CLI switch or service credential can select a project.
import type {V5Decision} from './v5-target.ts';
export const approval: V5Decision | null = null;
