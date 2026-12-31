import {
  Notice,
  PluginSettingTab,
  Setting,
  type App,
  type Plugin,
  type SettingDefinitionItem,
} from "obsidian";
import type { Settings, DisplayIdentitySetting } from "../types/settings";
import type { Rule } from "../types/rule";
import type { DisplayDetectionMethod, DisplayIdentity } from "../types/environment";
import type { ConditionRegistry } from "../conditions/condition-registry";
import type { ActionRegistry } from "../actions/action-registry";
import type { RuleMatchInfo } from "../core/rule-engine";
import type { CommandLike, PluginManifestLike } from "../core/internal-api";
import { renderRuleList } from "./rule-list";
import { moveRule } from "../utils/rule-order";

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
}

function newRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultRule(): Rule {
  return {
    id: newRuleId(),
    name: "New rule",
    enabled: true,
    conditions: [
      { type: "display", property: "identity", operator: "equals", value: "external" },
    ],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "" }],
    priority: 10,
  };
}

const DETECTION_LABEL: Record<DisplayDetectionMethod, string> = {
  manual: "manual mapping",
  "electron-flag": "Electron internal flag",
  "heuristic-primary": "heuristic (unverified) — please set manually",
  unresolved: "unresolved — please set manually",
};

export class AdaptiveSettingTab extends PluginSettingTab {
  private lastEvaluationSignature: string | null = null;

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
        // 开场说明段。官方类型 `SettingDefinitionItem` 允许顶层就是一条含
        // `render` 的定义（`SettingDefinition`），它会渲染成「所有分组上方的一行」。
        name: "About",
        desc: "Automatically adapt your Obsidian workspace based on your display, window, and environment.",
        searchable: false,
        render: (setting: Setting) => {
          const block = this.createBlock(setting);
          block.createEl("p", {
            text: "Automatically adapt your Obsidian workspace based on your display, window, and environment.",
            cls: "aw-desc",
          });
          // 显式返回 undefined：Obsidian 会把 render 的返回值当「行销毁前的
          // 清理函数」调用，返回非函数值会抛 TypeError（设置页永远打不开）。
        },
      },
      {
        type: "group",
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
            },
          },
          {
            name: "Run commands on startup",
            desc:
              "By default, Execute command actions do not fire on the first evaluation after startup. " +
              "Enable this if your commands should also run when Obsidian starts.",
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
            name: "Rules",
            desc: "Rules are evaluated whenever the environment changes.",
            searchable: false,
            render: (setting: Setting) => {
              const block = this.createBlock(setting);
              this.renderRuleSection(block, this.host.pluginSettings);
            },
          },
        ],
      },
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
            },
          },
        ],
      },
    ];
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
    const signature = this.evaluationSignature();
    if (signature === this.lastEvaluationSignature) return;
    this.lastEvaluationSignature = signature;
    this.update();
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
        "anything detected as “heuristic (unverified)” is a guess — set it manually for reliable rules.",
      cls: "aw-desc",
    });

    const displays = this.host.listDisplays();
    const guesswork = displays.filter(
      (d) => d.detectionMethod === "heuristic-primary" || d.detectionMethod === "unresolved",
    );
    if (guesswork.length > 0) {
      const callout = body.createDiv({ cls: "aw-callout" });
      callout.createDiv({
        text: "⚠ Unverified display detection",
        cls: "aw-callout-title",
      });
      callout.createDiv({
        text:
          `${guesswork.length} display(s) could not be identified reliably on this system. ` +
          "Rules using “internal / external” will treat heuristics as provisional. " +
          "Set Identity manually below — the plugin will never silently guess.",
      });
    }

    if (displays.length === 0) {
      body.createDiv({ cls: "aw-empty", text: "No display information available." });
      return;
    }

    for (const display of displays) {
      const key = String(display.id);
      const current: DisplayIdentitySetting = settings.displayAssignments[key]?.identity ?? "auto";
      const setting = new Setting(body)
        .setName(display.label)
        .setDesc(
          `ID ${display.id} · ${display.size.width}×${display.size.height} DIP · ` +
            `scale ${display.scaleFactor} · current detection: ${DETECTION_LABEL[display.detectionMethod]}`,
        );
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

  private renderRuleSection(body: HTMLElement, settings: Settings): void {
    const summary = settings.enabled
      ? `Current environment: ${this.host.getEnvironmentSummary() ?? "not evaluated yet"}`
      : "Adaptive workspace is disabled — rules are not evaluated.";
    body.createDiv({ cls: "aw-env-summary", text: summary });

    const warnings = this.host.getEvaluationWarnings();
    if (warnings.length > 0) {
      const callout = body.createDiv({ cls: "aw-callout" });
      callout.createDiv({
        text: `⚠ ${warnings.length} rule warning(s)`,
        cls: "aw-callout-title",
      });
      callout.createDiv({
        text: "Conflicting or unsupported actions were skipped. Open Diagnostics for details.",
      });
    }

    new Setting(body).addButton((b) =>
      b.setButtonText("New rule").setCta().onClick(() => {
        this.host.openRuleEditor(createDefaultRule());
      }),
    );

    const listEl = body.createDiv({ cls: "aw-rule-list" });
    renderRuleList(this.app, listEl, settings.rules, this.host.conditionRegistry, this.host.actionRegistry, {
      onEdit: (rule) => this.host.openRuleEditor(rule),
      matched: (ruleId) => {
        if (!settings.enabled) return null;
        const match = this.host.getRuleMatches().find((m) => m.ruleId === ruleId);
        return match ? match.matched : null;
      },
      onToggle: (rule, enabled) => {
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
      },
      onDelete: (rule) => {
        void this.deleteRule(rule);
      },
      onMove: (rule, direction) => {
        const previousRules = settings.rules;
        const next = moveRule(settings.rules, rule.id, direction);
        if (next === settings.rules) return; // boundary no-op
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
    });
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
    const notice = new Notice(`Rule "${rule.name}" deleted.`, 10000);
    const undoButton = notice.messageEl.createEl("button", { text: "Undo", cls: "aw-undo" });
    undoButton.addEventListener("click", () => {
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
