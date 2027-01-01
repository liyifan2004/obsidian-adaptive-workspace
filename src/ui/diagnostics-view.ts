import { ItemView, Notice, type WorkspaceLeaf } from "obsidian";
import { DIAGNOSTICS_RENDER_DEBOUNCE_MS, VIEW_TYPE_DIAGNOSTICS } from "../config";
import type { ApiProbe, CapabilityTier, EnvironmentState } from "../types/environment";
import type { PluginDesireInfo, RuleMatchInfo } from "../core/rule-engine";
import type { EvaluateRecord, ManagedPluginRecord } from "../core/state-manager";
import type { LogEntry } from "../utils/logging";
import {
  aggregateLogEntries,
  capabilityTierLabel,
  detectionMethodLabel,
  formatEvaluationSummary,
  matchMethodLabel,
  windowStateLabel,
} from "./diagnostics-format";
import { createBadge, createIcon, type Tone } from "./ui-kit";

export interface DiagnosticsSnapshot {
  tier: CapabilityTier;
  probe: ApiProbe;
  state: EnvironmentState | null;
  ruleMatches: RuleMatchInfo[];
  pluginDesires: Map<string, PluginDesireInfo>;
  ledger: ManagedPluginRecord[];
  evaluateLog: readonly EvaluateRecord[];
  log: readonly LogEntry[];
}

export interface DiagnosticsHost {
  getSnapshot(): DiagnosticsSnapshot;
  runEvaluateNow(): void;
}

interface RowOptions {
  tone?: Tone;
  icon?: string;
  title?: string;
  badge?: { text: string; tone: Tone };
}

function bool(value: boolean): string {
  return value ? "Yes" : "No";
}

function timeLabel(time: number): string {
  return new Date(time).toLocaleTimeString();
}

function row(
  container: HTMLElement,
  label: string,
  value: string,
  options: RowOptions = {},
): HTMLElement {
  const line = container.createDiv({
    cls: `aw-diag-row${options.tone ? ` aw-tone-${options.tone}` : ""}`,
  });
  const labelEl = line.createSpan({ cls: "aw-diag-label" });
  if (options.icon) {
    createIcon(labelEl, options.icon, "aw-diag-icon");
  } else {
    // Reserve the icon slot so labels line up with or without an icon.
    labelEl.createSpan({ cls: "aw-icon aw-diag-icon" });
  }
  labelEl.createSpan({ text: label });
  if (options.title) line.setAttribute("title", options.title);
  const valueEl = line.createSpan({ cls: "aw-diag-value" });
  if (options.badge) createBadge(valueEl, options.badge.text, options.badge.tone);
  valueEl.createSpan({ text: value });
  return line;
}

function sectionHeading(parent: HTMLElement, title: string, action?: { text: string; onClick: () => void }): void {
  const header = parent.createDiv({ cls: "aw-diag-section-header" });
  header.createEl("h3", { text: title, cls: "aw-diag-heading" });
  if (action) {
    const button = header.createEl("button", {
      text: action.text,
      cls: "aw-text-button",
      attr: { type: "button" },
    });
    button.addEventListener("click", action.onClick);
  }
}

function environmentSummary(state: EnvironmentState | null): string {
  if (!state) return "Not evaluated yet";
  const display = state.display;
  if (display.id === -1) return "No display detected";
  const unverified =
    display.detectionMethod === "heuristic-primary" || display.detectionMethod === "unresolved";
  return (
    `${display.label} · ${display.identity}${unverified ? " (unverified)" : ""} · ` +
    `Window: ${windowStateLabel(state.window.state)}`
  );
}

interface ConflictInfo {
  pluginId: string;
  winner: PluginDesireInfo;
  loserRuleName: string;
  loserEnabled: boolean;
}

function collectConflicts(desires: ReadonlyMap<string, PluginDesireInfo>): ConflictInfo[] {
  const conflicts: ConflictInfo[] = [];
  for (const desire of desires.values()) {
    for (const lost of desire.overridden) {
      if (lost.enabled === desire.enabled) continue;
      conflicts.push({
        pluginId: desire.pluginId,
        winner: desire,
        loserRuleName: lost.ruleName,
        loserEnabled: lost.enabled,
      });
    }
  }
  return conflicts;
}

function conflictSentence(conflict: ConflictInfo): string {
  return (
    `"${conflict.loserRuleName}" wants ${conflict.pluginId} ${conflict.loserEnabled ? "on" : "off"}, ` +
    `but "${conflict.winner.ruleName}" wins`
  );
}

function isConflictWarning(warning: string): boolean {
  return warning.startsWith("Conflict on plugin");
}

/** Plain-text dump for bug reports (keeps raw probe details). */
export function formatDiagnosticsText(snap: DiagnosticsSnapshot): string {
  const lines: string[] = [];
  lines.push("Adaptive Workspace diagnostics");
  lines.push(`Generated: ${new Date().toLocaleString()}`);
  lines.push(`Capability: ${snap.tier}`);
  lines.push(`Environment: ${environmentSummary(snap.state)}`);
  if (snap.state) {
    const d = snap.state.display;
    lines.push(
      `Display: id=${d.id} label="${d.label}" identity=${d.identity} detection=${d.detectionMethod} ` +
        `size=${d.size.width}x${d.size.height} scale=${d.scaleFactor}`,
    );
    const w = snap.state.window;
    lines.push(
      `Window: state=${w.state} bounds=${w.bounds.x},${w.bounds.y},${w.bounds.width}x${w.bounds.height} ` +
        `matchedBy=${w.matchMethod} (${w.matchNote})`,
    );
  }
  lines.push("");
  lines.push("Rules:");
  if (snap.ruleMatches.length === 0) lines.push("- none defined");
  for (const match of snap.ruleMatches) {
    const stateLabel = !match.enabled ? "not enabled" : match.matched ? "matching" : "not matching";
    lines.push(`- ${match.ruleName} [${stateLabel}]`);
  }
  for (const conflict of collectConflicts(snap.pluginDesires)) {
    lines.push(`- conflict: ${conflictSentence(conflict)}`);
  }
  lines.push("");
  lines.push("Managed plugins:");
  if (snap.ledger.length === 0) lines.push("- none yet");
  for (const record of snap.ledger) {
    lines.push(
      `- ${record.pluginId}: current=${record.current === null ? "?" : record.current ? "ON" : "OFF"} ` +
        `desired=${record.desired === null ? "?" : record.desired ? "ON" : "OFF"} ` +
        `last=${record.lastAction ?? "none"}${record.lastError ? ` error=${record.lastError}` : ""}`,
    );
  }
  lines.push("");
  lines.push("Evaluate log:");
  if (snap.evaluateLog.length === 0) lines.push("- none");
  for (const entry of snap.evaluateLog) {
    lines.push(`- ${timeLabel(entry.time)} ${formatEvaluationSummary(entry)}`);
    for (const warning of entry.warnings) lines.push(`  warning: ${warning}`);
    for (const error of entry.errors) lines.push(`  error: ${error}`);
  }
  lines.push("");
  lines.push("Plugin log:");
  for (const entry of snap.log) {
    lines.push(
      `- ${timeLabel(entry.time)} ${entry.level}: ${entry.message}${entry.detail ? ` — ${entry.detail}` : ""}`,
    );
  }
  const probe = snap.probe;
  lines.push("");
  lines.push(
    `Probe: remote=${bool(probe.remote)} via=${probe.via} screen=${bool(probe.screen)} ` +
      `browserWindow=${bool(probe.browserWindow)} plugins=${bool(probe.plugins)} commands=${bool(probe.commands)}`,
  );
  for (const note of probe.notes) lines.push(`- note: ${note}`);
  return lines.join("\n");
}

export class DiagnosticsView extends ItemView {
  private renderTimer: number | null = null;
  /** An evaluation finished while the panel was hidden — render when it is shown again. */
  private dirty = false;
  private expandEvaluateLog = false;
  private expandPluginLog = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: DiagnosticsHost,
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_DIAGNOSTICS;
  }

  override getDisplayText(): string {
    return "Adaptive workspace diagnostics";
  }

  override getIcon(): string {
    return "activity";
  }

  override async onOpen(): Promise<void> {
    // When the panel sits in a background sidebar tab, isShown() is false and
    // requestRender() only flags it dirty. Re-render once the tab is revealed.
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.dirty) this.requestRender();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        if (this.dirty) this.requestRender();
      }),
    );
    this.render();
  }

  /**
   * Called after every evaluation. Coalesces bursts into one render, skips
   * hidden panels, and keeps the reader's scroll position.
   */
  requestRender(): void {
    if (this.contentEl.isConnected === false || !this.contentEl.isShown()) {
      this.dirty = true;
      return;
    }
    if (this.renderTimer !== null) return;
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = null;
      this.render();
    }, DIAGNOSTICS_RENDER_DEBOUNCE_MS);
  }

  render(): void {
    if (this.renderTimer !== null) {
      window.clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    const el = this.contentEl;
    const scrollTop = el.scrollTop;
    el.empty();
    this.dirty = false;
    const snapshot = this.host.getSnapshot();

    this.renderHeader(el, snapshot);
    this.renderSummary(el, snapshot);
    this.renderMachineDetails(el, snapshot);
    this.renderRules(el, snapshot);
    this.renderManagedPlugins(el, snapshot);
    this.renderEvaluateLog(el, snapshot);
    this.renderPluginLog(el, snapshot);

    el.scrollTop = scrollTop;
  }

  override async onClose(): Promise<void> {
    if (this.renderTimer !== null) {
      window.clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.contentEl.empty();
  }

  /* ---------------- sections ---------------- */

  private renderHeader(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    const header = el.createDiv({ cls: "aw-diag-header" });
    header.createDiv({ text: "Adaptive workspace diagnostics", cls: "aw-diag-title" });
    const actions = header.createDiv({ cls: "aw-diag-actions" });
    const evaluate = actions.createEl("button", {
      text: "Evaluate now",
      cls: "aw-diag-button",
      attr: { type: "button" },
    });
    evaluate.addEventListener("click", () => this.host.runEvaluateNow());
    const copy = actions.createEl("button", {
      text: "Copy diagnostics",
      cls: "aw-diag-button",
      attr: { type: "button" },
    });
    copy.addEventListener("click", () => {
      void this.copyDiagnostics(snapshot);
    });
  }

  private renderSummary(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    sectionHeading(el, "Summary");
    row(el, "Environment", environmentSummary(snapshot.state));

    const matched = snapshot.ruleMatches.filter((m) => m.matched).map((m) => m.ruleName);
    row(el, "Matching rules", matched.length > 0 ? matched.join(", ") : "None");

    const conflicts = collectConflicts(snapshot.pluginDesires);
    if (conflicts.length > 0) {
      row(el, "Conflicts", `${conflicts.length} — see Rules`, {
        tone: "warning",
        icon: "alert-triangle",
      });
    } else {
      row(el, "Conflicts", "None");
    }

    const errors = snapshot.ledger.filter((record) => record.lastError);
    if (errors.length > 0) {
      row(el, "Managed plugins", `${snapshot.ledger.length} tracked · ${errors.length} with errors`, {
        tone: "error",
        icon: "x-circle",
      });
    } else {
      row(el, "Managed plugins", `${snapshot.ledger.length} tracked`);
    }

    const last = snapshot.evaluateLog[snapshot.evaluateLog.length - 1];
    row(
      el,
      "Last evaluation",
      last === undefined ? "No evaluations yet" : `${timeLabel(last.time)} · ${formatEvaluationSummary(last)}`,
    );

    if (snapshot.tier !== "full") {
      row(el, "Capability", capabilityTierLabel(snapshot.tier), {
        tone: "warning",
        icon: "alert-triangle",
      });
    }
  }

  private renderMachineDetails(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    const details = el.createEl("details", { cls: "aw-diag-details" });
    details.createEl("summary", {
      text: "Machine details (capability, display, window)",
      cls: "aw-diag-summary",
    });

    sectionHeading(details, "Capability");
    row(details, "Level", capabilityTierLabel(snapshot.tier));
    row(details, "Electron remote", bool(snapshot.probe.remote), {
      title: snapshot.probe.remote ? snapshot.probe.via : "Not available",
    });
    row(details, "Browser window access", bool(snapshot.probe.browserWindow));
    row(details, "Screen module", bool(snapshot.probe.screen));
    row(details, "Plugin actions", bool(snapshot.probe.plugins));
    row(details, "Command actions", bool(snapshot.probe.commands));
    for (const note of snapshot.probe.notes) {
      row(details, "Warning", note, { tone: "warning", icon: "alert-triangle" });
    }

    sectionHeading(details, "Display");
    const display = snapshot.state?.display;
    if (display && display.id !== -1) {
      const unverified =
        display.detectionMethod === "heuristic-primary" || display.detectionMethod === "unresolved";
      row(details, "Display", display.label);
      row(details, "Identity", `${display.identity}${unverified ? " (unverified)" : ""}`);
      row(details, "Detected by", detectionMethodLabel(display.detectionMethod), {
        title: display.detectionMethod,
      });
      row(
        details,
        "Electron internal flag",
        display.electronInternal === null ? "Not available" : bool(display.electronInternal),
      );
      row(details, "Bounds", `${display.bounds.x}, ${display.bounds.y}, ${display.bounds.width}×${display.bounds.height}`);
      row(details, "Resolution (DIP)", `${display.size.width}×${display.size.height}`);
      row(details, "Work area", `${display.workArea.width}×${display.workArea.height}`);
      row(details, "Scale factor", String(display.scaleFactor));
    } else {
      row(details, "Display", "Unavailable");
    }

    sectionHeading(details, "Window");
    const windowInfo = snapshot.state?.window;
    if (windowInfo) {
      row(details, "Bounds", `${windowInfo.bounds.x}, ${windowInfo.bounds.y}, ${windowInfo.bounds.width}×${windowInfo.bounds.height}`);
      row(details, "State", windowStateLabel(windowInfo.state));
      row(details, "Maximized", bool(windowInfo.maximized));
      row(details, "Fullscreen", bool(windowInfo.fullscreen));
      row(details, "Spans displays", bool(windowInfo.spanning));
      row(details, "Matched by", matchMethodLabel(windowInfo.matchMethod), {
        title: windowInfo.matchNote,
      });
    } else {
      row(details, "Window", "Unavailable");
    }

    sectionHeading(details, "Obsidian");
    const obsidian = snapshot.state?.obsidian;
    if (obsidian) {
      row(details, "Vault", obsidian.vault);
      row(details, "Theme", obsidian.theme);
      row(details, "Active file", obsidian.activeFile ?? "None");
    }
  }

  private renderRules(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    sectionHeading(el, "Rules");
    if (snapshot.ruleMatches.length === 0) {
      row(el, "Rules", "None defined yet");
    }
    for (const match of snapshot.ruleMatches) {
      if (!match.enabled) {
        row(el, "Not enabled", match.ruleName, { icon: "circle-slash" });
      } else if (match.matched) {
        row(el, "Matching", match.ruleName, { tone: "success", icon: "check" });
      } else {
        row(el, "Not matching", match.ruleName, { icon: "circle-minus" });
      }
    }
    for (const conflict of collectConflicts(snapshot.pluginDesires)) {
      row(el, "Conflict", conflictSentence(conflict), { tone: "warning", icon: "alert-triangle" });
    }
  }

  private renderManagedPlugins(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    sectionHeading(el, "Managed plugins");
    row(
      el,
      "Note",
      "Plugin states are not restored when Adaptive Workspace is disabled or uninstalled.",
    );
    if (snapshot.ledger.length === 0) {
      row(el, "Managed", "None yet");
    }
    for (const record of snapshot.ledger) {
      row(
        el,
        record.pluginId,
        `Current: ${record.current === null ? "?" : record.current ? "ON" : "OFF"} · ` +
          `Desired: ${record.desired === null ? "?" : record.desired ? "ON" : "OFF"} · ` +
          `Last action: ${record.lastAction ?? "none"}`,
      );
      if (record.lastError) {
        row(el, "Error", record.lastError, { tone: "error", icon: "x-circle" });
      }
    }
  }

  private renderEvaluateLog(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    const total = snapshot.evaluateLog.length;
    const recentLimit = 8;
    const records = this.expandEvaluateLog
      ? [...snapshot.evaluateLog].reverse()
      : snapshot.evaluateLog.slice(-recentLimit).reverse();
    const title =
      total > recentLimit
        ? `Evaluate log · ${this.expandEvaluateLog ? `all ${total}` : `${recentLimit} of ${total}`}`
        : `Evaluate log (${total})`;
    sectionHeading(
      el,
      title,
      total > recentLimit
        ? {
            text: this.expandEvaluateLog ? "Show recent" : "Show all",
            onClick: () => {
              this.expandEvaluateLog = !this.expandEvaluateLog;
              this.render();
            },
          }
        : undefined,
    );

    if (records.length === 0) row(el, "Log", "No evaluations yet");
    const seenWarnings = new Set<string>();
    for (const entry of records) {
      const actionCount = entry.pluginActions.length + entry.commandActions.length;
      const parts = [`${entry.matchedRuleIds.length} matched`, `${actionCount} actions`];
      if (entry.errors.length > 0) {
        parts.push(`${entry.errors.length} ${entry.errors.length === 1 ? "error" : "errors"}`);
      }
      if (entry.warnings.length > 0) {
        parts.push(`${entry.warnings.length} ${entry.warnings.length === 1 ? "warning" : "warnings"}`);
      }
      const hasErrors = entry.errors.length > 0;
      const hasWarnings = entry.warnings.length > 0;
      row(el, timeLabel(entry.time), parts.join(" · "), {
        tone: hasErrors ? "error" : hasWarnings ? "warning" : undefined,
        icon: hasErrors ? "x-circle" : hasWarnings ? "alert-triangle" : undefined,
        title: hasErrors
          ? "Errors are listed under Managed plugins."
          : hasWarnings
            ? "Warnings are summarized under Rules."
            : undefined,
      });
      for (const action of entry.pluginActions) row(el, "Plugin action", action);
      for (const action of entry.commandActions) row(el, "Command", action);
      for (const warning of entry.warnings) {
        if (isConflictWarning(warning) || seenWarnings.has(warning)) continue;
        seenWarnings.add(warning);
        row(el, "Warning", warning, { tone: "warning", icon: "alert-triangle" });
      }
    }
  }

  private renderPluginLog(el: HTMLElement, snapshot: DiagnosticsSnapshot): void {
    const groups = aggregateLogEntries(snapshot.log);
    const recentLimit = 10;
    const visible = this.expandPluginLog ? groups : groups.slice(0, recentLimit);
    const title =
      groups.length > recentLimit
        ? `Plugin log · ${this.expandPluginLog ? `all ${groups.length}` : `${recentLimit} of ${groups.length}`}`
        : `Plugin log (${groups.length})`;
    sectionHeading(
      el,
      title,
      groups.length > recentLimit
        ? {
            text: this.expandPluginLog ? "Show recent" : "Show all",
            onClick: () => {
              this.expandPluginLog = !this.expandPluginLog;
              this.render();
            },
          }
        : undefined,
    );

    if (visible.length === 0) row(el, "Log", "No entries yet");
    for (const group of visible) {
      const levelLabel = group.level === "error" ? "Error" : group.level === "warn" ? "Warning" : "Info";
      const levelTone: Tone = group.level === "error" ? "error" : group.level === "warn" ? "warning" : "muted";
      const suffix =
        group.count > 1 ? ` · ×${group.count} since ${timeLabel(group.earliestTime)}` : "";
      row(
        el,
        timeLabel(group.latestTime),
        `${group.message}${group.detail ? ` — ${group.detail}` : ""}${suffix}`,
        {
          tone: group.level === "info" ? undefined : levelTone,
          icon: group.level === "error" ? "x-circle" : group.level === "warn" ? "alert-triangle" : undefined,
          badge: { text: levelLabel, tone: levelTone },
        },
      );
    }
  }

  private async copyDiagnostics(snapshot: DiagnosticsSnapshot): Promise<void> {
    try {
      await activeWindow.navigator.clipboard.writeText(formatDiagnosticsText(snapshot));
      new Notice("Diagnostics copied to clipboard.");
    } catch {
      new Notice("Could not copy diagnostics to the clipboard.");
    }
  }
}
