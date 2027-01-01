import { SuggestModal, type App } from "obsidian";
import type { CommandLike, PluginManifestLike } from "../core/internal-api";
import { isLikelyToggleCommand } from "../actions/command-action";
import { createIcon } from "./ui-kit";

/** Pick a target plugin from the installed manifests. */
export class PluginSuggestModal extends SuggestModal<PluginManifestLike> {
  constructor(
    app: App,
    private readonly items: PluginManifestLike[],
    private readonly onPick: (item: PluginManifestLike) => void,
    private readonly onClosed?: () => void,
  ) {
    super(app);
    this.setPlaceholder("Search installed plugins…");
  }

  override onClose(): void {
    super.onClose();
    this.onClosed?.();
  }

  override getSuggestions(query: string): PluginManifestLike[] {
    const q = query.toLowerCase();
    return this.items.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }

  override onNoSuggestion(): void {
    this.emptyStateText =
      this.items.length === 0
        ? "No other plugins are installed. Adaptive Workspace can only manage plugins you already have — install one from Community plugins first."
        : "No matching plugins. Try a different search.";
    super.onNoSuggestion();
  }

  override renderSuggestion(item: PluginManifestLike, el: HTMLElement): void {
    el.createDiv({ text: item.name, cls: "aw-pick-title" });
    el.createDiv({ text: item.id, cls: "aw-pick-id" });
    if (item.description) el.createDiv({ text: item.description, cls: "aw-pick-desc" });
  }

  override onChooseSuggestion(item: PluginManifestLike): void {
    this.onPick(item);
  }
}

function namespaceLabel(namespace: string, pluginNames: ReadonlyMap<string, string>): string {
  const pluginName = pluginNames.get(namespace);
  if (pluginName) return pluginName;
  const words = namespace.replace(/[-_]/g, " ").trim();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : namespace;
}

function toggleRatio(results: CommandLike[]): { toggles: number; ratio: number } {
  const toggles = results.filter((c) => isLikelyToggleCommand(c.id, c.name)).length;
  return { toggles, ratio: results.length > 0 ? toggles / results.length : 0 };
}

/**
 * Pick a registered command. Toggle-like commands are flagged once in a
 * summary line when most results are toggle commands, so a search for
 * "toggle" does not repeat the same warning on every row.
 */
export class CommandSuggestModal extends SuggestModal<CommandLike> {
  private summaryEl: HTMLElement | null = null;
  private showInlineWarnings = false;
  private lastResults: CommandLike[] = [];

  constructor(
    app: App,
    private readonly items: CommandLike[],
    private readonly onPick: (item: CommandLike) => void,
    private readonly pluginNames: ReadonlyMap<string, string> = new Map(),
    private readonly onClosed?: () => void,
  ) {
    super(app);
    this.setPlaceholder("Search commands…");
  }

  override onClose(): void {
    super.onClose();
    this.onClosed?.();
  }

  override onOpen(): void {
    super.onOpen();
    if (!this.summaryEl) {
      this.summaryEl = this.modalEl.createDiv({ cls: "aw-pick-summary aw-tone-warning" });
      const parent = this.resultContainerEl.parentElement;
      if (parent) parent.insertBefore(this.summaryEl, this.resultContainerEl);
    }
    this.updateSummary(this.lastResults);
  }

  override getSuggestions(query: string): CommandLike[] {
    const q = query.toLowerCase();
    const results = this.items.filter(
      (c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q),
    );
    this.lastResults = results;
    this.updateSummary(results);
    return results;
  }

  private updateSummary(results: CommandLike[]): void {
    const { toggles, ratio } = toggleRatio(results);
    const useSummary = results.length > 0 && toggles > 0 && ratio >= 0.5;
    this.showInlineWarnings = results.length > 0 && toggles > 0 && !useSummary;
    const el = this.summaryEl;
    if (!el) return;
    el.empty();
    if (!useSummary) {
      el.removeClass("aw-pick-summary-visible");
      return;
    }
    el.addClass("aw-pick-summary-visible");
    createIcon(el, "alert-triangle", "aw-pick-summary-icon");
    el.createSpan({
      text:
        `${toggles} of ${results.length} results are toggle commands — ` +
        "they switch something on or off each time they run.",
    });
  }

  override renderSuggestion(item: CommandLike, el: HTMLElement): void {
    el.createDiv({ text: item.name, cls: "aw-pick-title" });
    const namespace = item.id.split(":")[0] ?? item.id;
    el.createDiv({
      text: `${namespaceLabel(namespace, this.pluginNames)} · ${item.id}`,
      cls: "aw-pick-id",
    });
    if (this.showInlineWarnings && isLikelyToggleCommand(item.id, item.name)) {
      const warning = el.createDiv({ cls: "aw-pick-warning aw-tone-warning" });
      createIcon(warning, "alert-triangle", "aw-pick-warning-icon");
      warning.createSpan({ text: "Toggle command — switches something on or off" });
    }
  }

  override onChooseSuggestion(item: CommandLike): void {
    this.onPick(item);
  }
}
