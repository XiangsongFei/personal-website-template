// Only the explicitly requested live artifact is production-only. Source and
// local contract tests keep the existing isolated adapters.
declare const __ECV_LIVE_ONLY__: boolean;
export const productionBuild=typeof __ECV_LIVE_ONLY__!=='undefined'&&__ECV_LIVE_ONLY__;
