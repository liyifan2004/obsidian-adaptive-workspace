import type { EvaluateRecord } from "../core/state-manager";
import type { LogEntry, LogLevel } from "../utils/logging";
import type { CapabilityTier, DisplayDetectionMethod, MatchMethod, WindowState } from "../types/environment";

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

export function formatEvaluationSummary(
  entry: Pick<EvaluateRecord, "matchedRuleIds" | "pluginActions" | "commandActions" | "warnings" | "errors">,
): string {
  const parts = [
    `${entry.matchedRuleIds.length} matched`,
    `${entry.pluginActions.length + entry.commandActions.length} actions`,
  ];
  if (entry.errors.length > 0) parts.push(plural(entry.errors.length, "error"));
  if (entry.warnings.length > 0) parts.push(plural(entry.warnings.length, "warning"));
  return parts.join(" · ");
}

export function formatEvaluationLine(entry: EvaluateRecord): string {
  return `${new Date(entry.time).toLocaleTimeString()} · ${formatEvaluationSummary(entry)}`;
}

/** User-facing tier label — never print the raw "full"/"degraded" identifier alone. */
export function capabilityTierLabel(tier: CapabilityTier): string {
  switch (tier) {
    case "full":
      return "Full — window geometry and plugin control available";
    case "limited":
      return "Limited — some actions are unavailable";
    case "degraded":
      return "Degraded — using the DOM fallback";
    default:
      return tier;
  }
}

export function detectionMethodLabel(method: DisplayDetectionMethod): string {
  switch (method) {
    case "manual":
      return "Set manually";
    case "electron-flag":
      return "Reported by Electron";
    case "heuristic-primary":
      return "Guessed from the primary display (unverified)";
    case "unresolved":
      return "Could not be determined";
    default:
      return method;
  }
}

export function matchMethodLabel(method: MatchMethod): string {
  switch (method) {
    case "intersection-area":
      return "Largest overlap with a display";
    case "electron-getDisplayMatching":
      return "Reported by Electron";
    case "dom-fallback":
      return "Window position estimate (DOM fallback)";
    default:
      return method;
  }
}

export function windowStateLabel(state: WindowState): string {
  switch (state) {
    case "normal":
      return "Normal (windowed)";
    case "maximized":
      return "Maximized";
    case "fullscreen":
      return "Fullscreen";
    case "minimized":
      return "Minimized";
    default:
      return state;
  }
}

export interface AggregatedLogEntry {
  level: LogLevel;
  message: string;
  detail?: string;
  count: number;
  latestTime: number;
  earliestTime: number;
}

/**
 * Collapse identical log lines (same level, message and detail) into one row
 * with a count and the time range they appeared in. Ordered newest first.
 */
export function aggregateLogEntries(entries: readonly LogEntry[]): AggregatedLogEntry[] {
  const groups: AggregatedLogEntry[] = [];
  const byKey = new Map<string, AggregatedLogEntry>();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry) continue;
    const key = `${entry.level}\u0000${entry.message}\u0000${entry.detail ?? ""}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
      existing.earliestTime = Math.min(existing.earliestTime, entry.time);
      existing.latestTime = Math.max(existing.latestTime, entry.time);
      continue;
    }
    const group: AggregatedLogEntry = {
      level: entry.level,
      message: entry.message,
      detail: entry.detail,
      count: 1,
      latestTime: entry.time,
      earliestTime: entry.time,
    };
    byKey.set(key, group);
    groups.push(group);
  }
  return groups;
}
