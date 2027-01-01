import {
  Notice,
  PluginSettingTab,
  Setting,
  setIcon,
  type App,
  type Plugin,
  type SettingDefinition,
  type SettingDefinitionItem,
  type SettingDefinitionList,
} from "obsidian";
import type { Settings, DisplayIdentitySetting } from "../types/settings";
import type { Rule } from "../types/rule";
import type { DisplayDetectionMethod, DisplayIdentity } from "../types/environment";
import type { ConditionRegistry } from "../conditions/condition-registry";
import type { ActionRegistry } from "../actions/action-registry";
import type { RuleMatchInfo } from "../core/rule-engine";
import type { CommandLike, PluginManifestLike } from "../core/internal-api";
import type { EvaluateRecord } from "../core/state-manager";
import { summarizeRule } from "../core/rule-description";
import { confirmDeleteRule, decorateRuleRow } from "./rule-list";
import { createBadge, createCallout } from "./ui-kit";
import { formatEvaluationSummary } from "./diagnostics-format";
import { orderedRules, reorderRules } from "../utils/rule-order";

export interface DisplayRowInfo {
  id: number;
  label: string;
  size: { width: number; height: number };
  scaleFactor: number;
  identity: DisplayIdentity;
  detectionMethod: DisplayDetectionMethod;
}

export interface SettingsTabHost {
  pluginSettings: Settings;
  /** Persist settings; resolves to false when the write failed (callers roll back). */
  saveSettings(): Promise<boolean>;
  listDisplays(): DisplayRowInfo[];
  listPlugins(): PluginManifestLike[];
  listCommands(): CommandLike[];
  conditionRegistry: ConditionRegistry;
  actionRegistry: ActionRegistry;
  openRuleEditor(rule: Rule): void;
  openDiagnostics(): void;
  runEvaluateNow(): void;
  refreshSettingsTab(): void;
  getRuleMatches(): readonly RuleMatchInfo[];
  getEnvironmentSummary(): string | null;
  getEvaluationWarnings(): readonly string[];
  /** Most recent evaluation record, used for the inline "last evaluated" status. */
  getLastEvaluation(): EvaluateRecord | null;
}

const INTRO_TEXT =
  "Automatically adapt your Obsidian workspace based on your display, window, and environment.";

function newRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultRule(priority = 10): Rule {
  return {
    id: newRuleId(),
    name: "New rule",
    enabled: true,
    conditions: [
      { type: "display", property: "identity", operator: "equals", value: "external" },
    ],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "" }],
    priority,
  };
}

/** New rules go to the bottom: lowest priority, so existing rules keep winning. */
export function createNewRule(rules: readonly Rule[]): Rule {
  const lowest = rules.reduce(
    (min, rule) => Math.min(min, rule.priority),
    Number.POSITIVE_INFINITY,
  );
  return createDefaultRule(Number.isFinite(lowest) ? lowest - 1 : 10);
}

const RULE_EMPTY_STATE_TEXT =
  "No rules yet. A rule combines display or window conditions with actions to adapt your workspace automatically.";

function createRuleEmptyState(): DocumentFragment {
  return createFragment((fragment) => {
    const row = fragment.createDiv({ cls: "aw-empty-state" });
    const iconEl = row.createSpan({ cls: "aw-empty-state-icon" });
    setIcon(iconEl, "list-plus");
    row.createSpan({ text: RULE_EMPTY_STATE_TEXT, cls: "aw-empty-state-text" });
  });
}

const DETECTION_LABEL: Record<DisplayDetectionMethod, string> = {
  manual: "set manually",
  "electron-flag": "reported by Electron",
  "heuristic-primary": "heuristic (unverified)",
  unresolved: "unresolved",
};

function isUnverified(method: DisplayDetectionMethod): boolean {
  return method === "heuristic-primary" || method === "unresolved";
}

/** Unresolved dot in the display row badge, in the same words as the environment summary. */
function identityLabel(display: DisplayRowInfo): string {
  return `${display.identity}${isUnverified(display.detectionMethod) ? " (unverified)" : ""}`;
}

/** Keyed declarative item — Obsidian reuses rows by `id` when re-rendering a list. */
type KeyedSettingDefinition = SettingDefinition & { id?: string };

export class AdaptiveSettingTab extends PluginSettingTab {
  private lastEvaluationSignature: string | null = null;
  private evaluateStatusEl: HTMLElement | null = null;

  /**
   * 把声明式定义里的自定义内容做成占满整行的块。
   *
   * Obsidian 的 Setting 行是 `settingEl > (infoEl, controlEl)` 的横排布局，
   * 直接往 `controlEl` 里画内容会被挤在右侧的窄列里（实测约 82px）。
   * 这里让设置行退化为块级容器（隐藏 info/control，见 styles.css 的
   * `.aw-block-setting`），再把内容画到整行宽的 `.aw-block` 里。
   */
  private createBlock(setting: Setting): HTMLElement {
    setting.settingEl.addClass("aw-block-setting");
    const existing = setting.settingEl.querySelector<HTMLElement>(".aw-block");
    if (existing) {
      // 声明式 render 回调会在 update() 时对同一行再次调用：复用并清空旧块，
      // 不能每次追加新的 .aw-block（否则整组内容会重复渲染）。
      existing.empty();
      return existing;
    }
    return setting.settingEl.createDiv({ cls: "aw-block" });
  }

  constructor(
    app: App,
    plugin: Plugin,
    private readonly host: SettingsTabHost,
  ) {
    super(app, plugin);
  }

  /**
   * 声明式设置定义（Obsidian 1.13+，当前 minAppVersion 即 1.13.0）。
   *
   * Obsidian 自己渲染这些定义，并把每一项登记进**设置搜索**
   * （用户在设置里搜「display」「rules」能直接定位到本插件）。
   *
   * **本方法必须保持廉价**：Obsidian 会在每次 `update()` 时重新调用它。
   * 所以这里不能读实时状态（`host.listDisplays()` 之类）——
   * 需要实时数据的部分放在 `render` 回调里（渲染时才求值）。
   */
  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        items: [
          {
            name: "About",
            desc: INTRO_TEXT,
            searchable: false,
            render: (setting: Setting) => {
              const block = this.createBlock(setting);
              block.createEl("p", { text: INTRO_TEXT, cls: "aw-desc aw-intro" });
              // 显式返回 undefined：Obsidian 会把 render 的返回值当「行销毁前的
              // 清理函数」调用，返回非函数值会抛 TypeError（设置页永远打不开）。
            },
          },
          {
            name: "Run commands on startup",
            desc:
              "By default, command actions do not fire when Obsidian starts. " +
              "Enable this if your commands should also run on startup.",
            render: (setting: Setting) => {
              const settings = this.host.pluginSettings;
              setting.addToggle((t) => {
                t.setValue(settings.runCommandsOnStartup).onChange(async (v) => {
                  await this.setControlValue("runCommandsOnStartup", v);
                });
              });
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Plugin state",
        items: [
          {
            name: "Enable adaptive workspace",
            desc:
              "When off, no rules are evaluated and nothing is changed. Plugin states produced while it " +
              "was enabled are kept as-is — this plugin never restores them on disable or uninstall.",
            render: (setting: Setting) => {
              const settings = this.host.pluginSettings;
              setting.addToggle((t) => {
                t.setValue(settings.enabled).onChange(async (v) => {
                  await this.setControlValue("enabled", v);
                });
              });
              setting.descEl.empty();
              createCallout(setting.descEl, {
                tone: "warning",
                icon: "alert-triangle",
                body:
                  "Turning this off stops all rules. Plugins that rules changed stay as they are — " +
                  "states are never restored on disable or uninstall.",
              });
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Display identity",
        items: [
          {
            // 这一项的内容依赖实时状态（当前接了几块屏、检测方式是什么），
            // 所以只能放在 render 回调里 —— getSettingDefinitions 必须保持廉价。
            name: "Display identity",
            desc: "Tell Adaptive Workspace which display is your laptop screen.",
            searchable: false,
            render: (setting: Setting) => {
              const block = this.createBlock(setting);
              this.renderDisplaySection(block, this.host.pluginSettings);
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Rules",
        items: [
          {
            name: "Rule status",
            desc: "Environment summary and rule warnings.",
            searchable: false,
            render: (setting: Setting) => {
              const block = this.createBlock(setting);
              this.renderRuleStatus(block, this.host.pluginSettings);
            },
          },
        ],
      },
      this.buildRuleListDefinition(this.host.pluginSettings),
      {
        type: "group",
        items: [
          {
            name: "Diagnostics",
            desc: "Inspect the live environment, matched rules and managed plugins.",
            render: (setting: Setting) => {
              setting.addButton((b) =>
                b.setButtonText("Open diagnostics").onClick(() => this.host.openDiagnostics()),
              );
              setting.addButton((b) => b.setButtonText("Evaluate now").onClick(() => this.host.runEvaluateNow()));
              const statusEl = setting.descEl.createDiv({ cls: "aw-eval-status" });
              this.evaluateStatusEl = statusEl;
              this.updateEvaluateStatus();
            },
          },
        ],
      },
    ];
  }

  private buildRuleListDefinition(settings: Settings): SettingDefinitionList {
    const sorted = orderedRules(settings.rules);
    const items: KeyedSettingDefinition[] = sorted.map((rule) => {
      const summary = summarizeRule(rule, this.host.conditionRegistry, this.host.actionRegistry);
      return {
        id: rule.id,
        name: rule.name,
        desc: summary,
        render: (setting: Setting) => {
          decorateRuleRow(setting, rule, summary, {
            matched: this.matchState(rule.id, settings),
            onToggle: (target, enabled) => this.setRuleEnabled(target, enabled),
            onEdit: (target) => this.host.openRuleEditor(target),
          });
        },
      };
    });

    return {
      type: "list",
      cls: "aw-rule-list",
      visible: settings.rules.length > 0,
      items,
      emptyState: createRuleEmptyState(),
      onReorder: (oldIndex, newIndex) => {
        const previousRules = settings.rules;
        const next = reorderRules(settings.rules, oldIndex, newIndex);
        if (next === settings.rules) return;
        settings.rules = next;
        void this.host.saveSettings().then((saved) => {
          if (!saved) {
            settings.rules = previousRules;
            this.refresh();
            return;
          }
          this.host.runEvaluateNow();
          this.refresh();
        });
      },
      onDelete: (index) => {
        const rule = orderedRules(settings.rules)[index];
        if (!rule) return;
        // Defer so the list's own focus management finishes first; otherwise
        // it would steal focus back from the confirmation modal.
        window.setTimeout(() => {
          confirmDeleteRule(this.app, rule, () => {
            void this.deleteRule(rule);
          });
        }, 0);
      },
    };
  }

  private newRule(settings: Settings): Rule {
    return createNewRule(settings.rules);
  }

  private matchState(ruleId: string, settings: Settings): boolean | null {
    if (!settings.enabled) return null;
    const match = this.host.getRuleMatches().find((m) => m.ruleId === ruleId);
    return match ? match.matched : null;
  }

  private setRuleEnabled(rule: Rule, enabled: boolean): void {
    const previous = rule.enabled;
    rule.enabled = enabled;
    void this.host.saveSettings().then((saved) => {
      if (!saved) {
        rule.enabled = previous;
        this.refresh();
        return;
      }
      this.host.runEvaluateNow();
    });
  }

  /**
   * 声明式控件的取值：统一从 host.pluginSettings 读。
   *
   * 基类默认读 `this.plugin.settings` —— 本插件的设置存在 host 里
   * （host 是插件与设置页之间的桥），所以必须覆写。
   */
  override getControlValue(key: string): unknown {
    const settings = this.host.pluginSettings as unknown as Record<string, unknown>;
    return settings[key];
  }

  /**
   * 声明式控件的写入：赋值 + 持久化 + 副作用。
   *
   * 保存失败时把内存值还原并重画，避免界面停在「看起来已保存」的错误状态。
   */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.host.pluginSettings as unknown as Record<string, unknown>;
    const previous = settings[key];

    if (key === "enabled") {
      settings["enabled"] = Boolean(value);
    } else if (key === "runCommandsOnStartup") {
      settings["runCommandsOnStartup"] = Boolean(value);
    } else {
      settings[key] = value;
    }

    const saved = await this.host.saveSettings();
    if (!saved) {
      settings[key] = previous;
      this.refresh();
      return;
    }

    // 主开关变了要立刻重新评估一次。
    if (key === "enabled") {
      this.host.runEvaluateNow();
    }
  }

  /**
   * 重画设置页（Obsidian 1.13+ 的官方刷新 API 是 `update()`）。
   */
  refresh(): void {
    if (this.containerEl.isConnected === false) return;
    this.lastEvaluationSignature = this.evaluationSignature();
    this.update();
  }

  /**
   * 评估结束后由插件调用：只有命中的规则、当前环境或警告数发生变化才重画，
   * 避免窗口拖动（300ms 防抖的评估）期间设置页被反复重建。
   */
  notifyEvaluation(): void {
    if (this.containerEl.isConnected === false) return;
    // Inline status under the Diagnostics buttons updates even when nothing
    // else changed — clicking "Evaluate now" must never feel like a no-op.
    this.updateEvaluateStatus();
    const signature = this.evaluationSignature();
    if (signature === this.lastEvaluationSignature) return;
    this.lastEvaluationSignature = signature;
    this.update();
  }

  private updateEvaluateStatus(): void {
    const el = this.evaluateStatusEl;
    if (!el) return;
    if (el.isConnected === false) return;
    const last = this.host.getLastEvaluation();
    const text = last
      ? `Last evaluation: ${new Date(last.time).toLocaleTimeString()} · ${formatEvaluationSummary(last)}`
      : "Not evaluated yet.";
    el.setText(text);
  }

  private evaluationSignature(): string {
    return JSON.stringify({
      enabled: this.host.pluginSettings.enabled,
      environment: this.host.getEnvironmentSummary(),
      matches: this.host.getRuleMatches().map((m) => [m.ruleId, m.matched]),
      warnings: this.host.getEvaluationWarnings().length,
    });
  }

  /* ---------------- display identity ---------------- */

  private renderDisplaySection(body: HTMLElement, settings: Settings): void {
    body.createEl("p", {
      text:
        "Tell Adaptive Workspace which display is your laptop screen. Auto keeps automatic detection; " +
        "a display marked “unverified” was guessed — set it manually for reliable rules.",
      cls: "aw-desc",
    });

    const displays = this.host.listDisplays();
    const guesswork = displays.filter((d) => isUnverified(d.detectionMethod));
    if (guesswork.length > 0) {
      const plural = guesswork.length === 1 ? "display" : "displays";
      createCallout(body, {
        tone: "warning",
        title: "Unverified display detection",
        body:
          `${guesswork.length} ${plural} could not be identified reliably on this system. ` +
          "Rules that use internal or external treat the guess as provisional. " +
          "Set the identity manually below — Adaptive Workspace never guesses silently.",
      });
    }

    if (displays.length === 0) {
      body.createDiv({ cls: "aw-empty", text: "No display information available." });
      return;
    }

    for (const display of displays) {
      const key = String(display.id);
      const current: DisplayIdentitySetting = settings.displayAssignments[key]?.identity ?? "auto";
      const unverified = isUnverified(display.detectionMethod);
      const setting = new Setting(body)
        .setName(display.label)
        .setDesc(
          `${display.size.width}×${display.size.height} DIP · scale ${display.scaleFactor} · ` +
            `detection: ${DETECTION_LABEL[display.detectionMethod]}`,
        )
        .setTooltip(`Display ID ${display.id} · currently treated as ${identityLabel(display)}`);
      createBadge(setting.nameEl, identityLabel(display), unverified ? "warning" : "muted");
      setting.addDropdown((d) => {
        d.addOption("auto", "Auto");
        d.addOption("internal", "Internal");
        d.addOption("external", "External");
        d.setValue(current);
        d.onChange(async (v) => {
          const previous = settings.displayAssignments[key];
          if (v === "auto") {
            delete settings.displayAssignments[key];
          } else {
            settings.displayAssignments[key] = {
              identity: v as DisplayIdentitySetting,
              label: display.label,
              width: display.size.width,
              height: display.size.height,
              scaleFactor: display.scaleFactor,
            };
          }
          const saved = await this.host.saveSettings();
          if (!saved) {
            if (previous) settings.displayAssignments[key] = previous;
            else delete settings.displayAssignments[key];
            this.refresh();
            return;
          }
          this.host.runEvaluateNow();
          this.refresh();
        });
      });
    }
  }

  /* ---------------- rules ---------------- */

  private renderRuleStatus(body: HTMLElement, settings: Settings): void {
    const summary = settings.enabled
      ? `Current environment: ${this.host.getEnvironmentSummary() ?? "Not evaluated yet"}`
      : "Adaptive workspace is disabled — rules are not evaluated.";

    if (settings.rules.length === 0) {
      body.createDiv({ cls: "aw-env-summary", text: summary });
      const empty = body.createDiv({ cls: "aw-empty-state" });
      const iconEl = empty.createSpan({ cls: "aw-empty-state-icon" });
      setIcon(iconEl, "list-plus");
      empty.createSpan({ text: RULE_EMPTY_STATE_TEXT, cls: "aw-empty-state-text" });
      this.createNewRuleButton(empty, settings);
      return;
    }

    const head = body.createDiv({ cls: "aw-rule-status-head" });
    const textColumn = head.createDiv({ cls: "aw-rule-status-text" });
    textColumn.createDiv({ cls: "aw-env-summary", text: summary });
    textColumn.createDiv({
      cls: "aw-rule-hint",
      text:
        "Rules are checked from top to bottom. When two rules conflict, the higher rule wins — " +
        "drag a rule by its handle to reorder.",
    });
    this.createNewRuleButton(head, settings);

    const warnings = this.host.getEvaluationWarnings();
    if (warnings.length > 0) {
      createCallout(body, {
        tone: "warning",
        title: `${warnings.length} rule ${warnings.length === 1 ? "warning" : "warnings"}`,
        body: "Conflicting or unsupported actions were skipped.",
        action: {
          text: "Open diagnostics",
          onClick: () => this.host.openDiagnostics(),
        },
      });
    }
  }

  private createNewRuleButton(parent: HTMLElement, settings: Settings): void {
    const button = parent.createEl("button", {
      text: "New rule",
      cls: "aw-new-rule-button mod-cta",
      attr: { type: "button" },
    });
    button.addEventListener("click", () => this.host.openRuleEditor(this.newRule(settings)));
  }

  private async deleteRule(rule: Rule): Promise<void> {
    const settings = this.host.pluginSettings;
    const index = settings.rules.findIndex((r) => r.id === rule.id);
    const previousRules = settings.rules;
    settings.rules = settings.rules.filter((r) => r.id !== rule.id);

    const saved = await this.host.saveSettings();
    if (!saved) {
      settings.rules = previousRules;
      this.refresh();
      return;
    }
    this.host.runEvaluateNow();
    this.refresh();
    this.showUndoNotice(rule, index);
  }

  private showUndoNotice(rule: Rule, index: number): void {
    const notice = new Notice("", 10000);
    notice.messageEl.empty();
    const row = notice.messageEl.createDiv({ cls: "aw-undo-row" });
    row.createSpan({ text: "Rule deleted. Undo within 10 seconds." });
    const undoButton = row.createEl("button", {
      text: "Undo",
      cls: "aw-undo-button",
      attr: { type: "button", "aria-label": `Undo deleting rule ${rule.name}` },
    });
    notice.messageEl.setAttribute("title", rule.name);
    undoButton.addEventListener("click", (event) => {
      event.stopPropagation();
      notice.hide();
      void this.restoreDeletedRule(rule, index);
    });
  }

  private async restoreDeletedRule(rule: Rule, index: number): Promise<void> {
    const settings = this.host.pluginSettings;
    if (settings.rules.some((r) => r.id === rule.id)) return;
    const insertAt = index >= 0 && index <= settings.rules.length ? index : settings.rules.length;
    settings.rules.splice(insertAt, 0, rule);

    const saved = await this.host.saveSettings();
    if (!saved) {
      settings.rules = settings.rules.filter((r) => r.id !== rule.id);
      this.refresh();
      return;
    }
    this.host.runEvaluateNow();
    this.refresh();
  }
}
