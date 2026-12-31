/** Plugin id — must match manifest.json. Also used for self-protection. */
export const PLUGIN_ID = "adaptive-workspace";

/** Debounce for high-frequency window events (resize / move), in milliseconds. */
export const EVALUATE_DEBOUNCE_MS = 300;

/**
 * Minimum interval between two executions of the SAME command triggered by
 * `onEvaluate` (CHANGELOG_DEV O-06, ADR 0008). Deferred executions run once
 * in a trailing pass so the final state is never lost. Manual evaluation
 * ("Evaluate workspace rules now") bypasses the limit.
 */
export const ON_EVALUATE_MIN_INTERVAL_MS = 2000;

/** How many evaluate records the diagnostics log keeps. */
export const EVALUATE_LOG_SIZE = 50;

/** How many general log entries are kept. */
export const PLUGIN_LOG_SIZE = 200;

/** View type of the diagnostics side panel. */
export const VIEW_TYPE_DIAGNOSTICS = "adaptive-workspace-diagnostics";

/**
 * Coalesce re-renders of the diagnostics panel. Evaluations are already
 * debounced, but bursts (drag + discrete events) must not rebuild the DOM
 * several times in a row.
 */
export const DIAGNOSTICS_RENDER_DEBOUNCE_MS = 150;

/**
 * A window is considered "spanning" when the second-largest display
 * intersection exceeds this fraction of the window area.
 */
export const SPANNING_RATIO_THRESHOLD = 0.1;
