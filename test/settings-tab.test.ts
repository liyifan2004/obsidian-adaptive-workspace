import { beforeEach, describe, expect, it } from "vitest";
import {
  Setting,
  __created,
  __createdSettings,
  __resetCreated,
  makeStubElement,
} from "./mocks/obsidian";
import { AdaptiveSettingTab, createDefaultRule, type SettingsTabHost } from "../src/ui/settings-tab";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/settings";
import type { Rule } from "../src/types/rule";
import type { RuleMatchInfo } from "../src/core/rule-engine";
import { ConditionRegistry } from "../src/conditions/condition-registry";
import { displayConditionDef } from "../src/conditions/display-condition";
import { windowConditionDef } from "../src/conditions/window-condition";
import { ActionRegistry } from "../src/actions/action-registry";
import { enablePluginActionDef, disablePluginActionDef } from "../src/actions/plugin-action";
import { executeCommandActionDef } from "../src/actions/command-action";

/**
 * Settings tab (declarative path only, minAppVersion 1.13.0).
 *
 * The same assertions that used to guard against declarative/imperative drift
 * now guard the single declarative path: cheap getSettingDefinitions(), live
 * data read in render callbacks, active rules visible on the page, and
 * rollback when saving fails.
 */

interface HostStub extends SettingsTabHost {
  savedCount: number;
  evaluateCount: number;
  saveSucceeds: boolean;
  ruleMatches: RuleMatchInfo[];
  environmentSummary: string | null;
  warnings: string[];
}

function makeRegistries(): { conditions: ConditionRegistry; actions: ActionRegistry } {
  const conditions = new ConditionRegistry();
  conditions.register(displayConditionDef);
  conditions.register(windowConditionDef);
  const actions = new ActionRegistry();
  actions.register(enablePluginActionDef);
  actions.register(disablePluginActionDef);
  actions.register(executeCommandActionDef);
  return { conditions, actions };
}

function makeHost(settings: Settings): HostStub {
  const { conditions, actions } = makeRegistries();
  const host: HostStub = {
    pluginSettings: settings,
    savedCount: 0,
    evaluateCount: 0,
    saveSucceeds: true,
    ruleMatches: [],
    environmentSummary: "Built-in display · internal · Window: normal",
    warnings: [],
    async saveSettings() {
      host.savedCount += 1;
      return host.saveSucceeds;
    },
    listDisplays: () => [
      {
        id: 1,
        label: "Built-in display",
        size: { width: 2560, height: 1600 },
        scaleFactor: 2,
        identity: "unknown",
        detectionMethod: "heuristic-primary",
      },
    ],
    listPlugins: () => [],
    listCommands: () => [],
    conditionRegistry: conditions,
    actionRegistry: actions,
    openRuleEditor: () => undefined,
    openDiagnostics: () => undefined,
    runEvaluateNow: () => {
      host.evaluateCount += 1;
    },
    refreshSettingsTab: () => undefined,
    getRuleMatches: () => host.ruleMatches,
    getEnvironmentSummary: () => host.environmentSummary,
    getEvaluationWarnings: () => host.warnings,
  };
  return host;
}

function makeTab(host: HostStub) {
  const tab = new AdaptiveSettingTab({} as never, {} as never, host);
  tab.containerEl = makeStubElement();
  return tab;
}

function flattenDefinitions(
  defs: unknown,
): Array<{ name?: string; render?: (setting: Setting) => unknown }> {
  const list = defs as Array<{
    type: string;
    items?: Array<{ name?: string; render?: (setting: Setting) => unknown }>;
    name?: string;
    render?: (setting: Setting) => unknown;
  }>;
  const out: Array<{ name?: string; render?: (setting: Setting) => unknown }> = [];
  for (const d of list) {
    if (d.type === "group" || d.type === "list") {
      out.push(...(d.items ?? []));
    } else {
      out.push({ name: d.name, render: d.render });
    }
  }
  return out;
}

function renderAll(tab: AdaptiveSettingTab): void {
  const items = flattenDefinitions(tab.getSettingDefinitions());
  for (const item of items) {
    if (!item.render) continue;
    item.render(new Setting(makeStubElement()));
  }
}

function makeRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "rule-a",
    name: "Rule A",
    enabled: true,
    conditions: [
      { type: "display", property: "identity", operator: "equals", value: "external" },
    ],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "obsidian-git" }],
    priority: 10,
    ...overrides,
  };
}

beforeEach(() => {
  __createdSettings.length = 0;
  __resetCreated();
});

describe("声明式设置定义", () => {
  it("包含 4 个分组，外加一个顶层开场说明块", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    const items = tab.getSettingDefinitions() as {
      type: string;
      heading?: string;
      items?: unknown[];
    }[];

    expect(items).toHaveLength(5);
    expect(items[0]?.type).not.toBe("group");
    const groups = items.slice(1);
    expect(groups.every((g) => g.type === "group")).toBe(true);
  });

  it("分组标题不含插件名，也不含 settings / options / general", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    const groups = (tab.getSettingDefinitions() as { heading?: string; type: string }[]).filter(
      (d) => d.type === "group",
    );
    for (const g of groups) {
      const h = g.heading ?? "";
      if (!h) continue;
      expect(h).not.toMatch(/adaptive workspace/i);
      expect(h).not.toMatch(/\bsettings\b/i);
      expect(h).not.toMatch(/\boptions\b/i);
      expect(h).not.toMatch(/\bgeneral\b/i);
    }
  });

  it("每一项的 render 都返回 undefined（不能返回 Setting 对象）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const items = flattenDefinitions(tab.getSettingDefinitions());

    let checked = 0;
    for (const item of items) {
      if (!item.render) continue;
      const result = item.render(new Setting(makeStubElement()));
      expect(result).toBeUndefined();
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("自定义块的内容画进的是还活着的容器", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const items = flattenDefinitions(tab.getSettingDefinitions());

    let checked = 0;
    for (const item of items) {
      if (!item.render) continue;
      const setting = new Setting(makeStubElement());
      item.render(setting);
      const control = setting.controlEl as unknown as { __detached?: boolean };
      expect(control.__detached).not.toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("getSettingDefinitions 不读实时状态", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    let displayReads = 0;
    const original = host.listDisplays.bind(host);
    host.listDisplays = () => {
      displayReads += 1;
      return original();
    };

    const tab = makeTab(host);
    tab.getSettingDefinitions();

    expect(
      displayReads,
      "getSettingDefinitions() 读了实时状态 —— 每次 update() 都会同步跨进程调一次",
    ).toBe(0);
  });

  it("render 回调里才读实时状态", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    let displayReads = 0;
    const original = host.listDisplays.bind(host);
    host.listDisplays = () => {
      displayReads += 1;
      return original();
    };

    const tab = makeTab(host);
    renderAll(tab);

    expect(displayReads, "render 回调没有读实时状态 —— 显示身份列表会是空的").toBeGreaterThan(0);
  });

  it("开场说明只出现一次", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    renderAll(tab);

    const hits = __created.filter((c) => c.text.includes("Automatically adapt"));
    expect(hits).toHaveLength(1);
  });
});

describe("刷新路径", () => {
  it("refresh 调用 1.13+ 的 update()", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    let updateCalls = 0;
    tab.update = () => {
      updateCalls += 1;
    };

    tab.refresh();
    expect(updateCalls).toBe(1);
  });

  it("设置页未挂载时 refresh 不重画", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    (tab.containerEl as unknown as { isConnected: boolean }).isConnected = false;
    let updateCalls = 0;
    tab.update = () => {
      updateCalls += 1;
    };

    tab.refresh();
    expect(updateCalls).toBe(0);
  });

  it("notifyEvaluation 只在环境 / 命中 / 警告变化时重画", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    let updateCalls = 0;
    tab.update = () => {
      updateCalls += 1;
    };

    tab.notifyEvaluation();
    tab.notifyEvaluation();
    expect(updateCalls).toBe(1);

    host.environmentSummary = "External display · external · Window: maximized";
    tab.notifyEvaluation();
    expect(updateCalls).toBe(2);
  });
});

describe("声明式控件的读写", () => {
  it("getControlValue 从 host.pluginSettings 读", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, enabled: false });
    const tab = makeTab(host);

    expect(tab.getControlValue("enabled")).toBe(false);
    expect(tab.getControlValue("runCommandsOnStartup")).toBe(false);
  });

  it("setControlValue 写入并保存；主开关额外触发一次评估", async () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    await tab.setControlValue("enabled", false);

    expect(host.pluginSettings.enabled).toBe(false);
    expect(host.savedCount).toBe(1);
    expect(host.evaluateCount).toBe(1);
  });

  it("setControlValue 改非主开关时不触发评估", async () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    await tab.setControlValue("runCommandsOnStartup", true);

    expect(host.pluginSettings.runCommandsOnStartup).toBe(true);
    expect(host.savedCount).toBe(1);
    expect(host.evaluateCount).toBe(0);
  });

  it("保存失败时还原内存值并重画（界面不能停在已保存的假象上）", async () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    host.saveSucceeds = false;
    const tab = makeTab(host);
    let updateCalls = 0;
    tab.update = () => {
      updateCalls += 1;
    };

    await tab.setControlValue("runCommandsOnStartup", true);

    expect(host.pluginSettings.runCommandsOnStartup).toBe(false);
    expect(host.savedCount).toBe(1);
    expect(host.evaluateCount).toBe(0);
    expect(updateCalls).toBe(1);
  });
});

describe("规则区可见性", () => {
  it("自定义块占满整行（不画进 controlEl），且聚合警告位于规则列表之前", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    host.warnings = [
      'Conflict on plugin "obsidian-git": "Rule B" wants OFF, but "Rule A" (priority 10) wins',
    ];
    const tab = makeTab(host);
    const rulesItem = flattenDefinitions(tab.getSettingDefinitions()).find((i) => i.name === "Rules");
    const setting = new Setting(makeStubElement());
    rulesItem?.render?.(setting);

    const settingEl = setting.settingEl as unknown as {
      __classes: string[];
      __children: Array<{ __created?: Array<{ cls: string }>; __children?: unknown[] }>;
    };
    expect(settingEl.__classes).toContain("aw-block-setting");
    expect((setting.controlEl as unknown as { __children: unknown[] }).__children).toHaveLength(0);

    const block = settingEl.__children.find((c) => c.__created?.[0]?.cls === "aw-block");
    expect(block).toBeDefined();
    const childClasses = (block?.__children ?? []).map(
      (c) => (c as { __created?: Array<{ cls: string }> }).__created?.[0]?.cls ?? "",
    );
    const calloutIndex = childClasses.indexOf("aw-callout");
    const listIndex = childClasses.indexOf("aw-rule-list");
    expect(calloutIndex).toBeGreaterThan(-1);
    expect(listIndex).toBeGreaterThan(calloutIndex);
    expect(childClasses.indexOf("aw-env-summary")).toBeLessThan(calloutIndex);
  });

  it("同一 Setting 重复 render（update）不会重复追加 .aw-block", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const item = flattenDefinitions(tab.getSettingDefinitions()).find(
      (i) => i.name === "Display identity",
    );
    const setting = new Setting(makeStubElement());
    item?.render?.(setting);
    item?.render?.(setting);

    const settingEl = setting.settingEl as unknown as {
      __children: Array<{
        __created?: Array<{ cls: string }>;
        __children?: unknown[];
      }>;
    };
    const blocks = settingEl.__children.filter((c) => c.__created?.[0]?.cls === "aw-block");
    expect(blocks).toHaveLength(1);
    const paragraphCount = (blocks[0]?.__children ?? []).filter((c) =>
      ((c as { __created?: Array<{ tag?: string }> }).__created ?? []).some((e) => e.tag === "p"),
    ).length;
    expect(paragraphCount).toBe(1);
  });

  it("显示当前环境摘要", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    renderAll(tab);

    const summary = __created.find((c) => c.cls === "aw-env-summary");
    expect(summary?.text).toContain("Current environment: Built-in display · internal · Window: normal");
  });

  it("命中的规则行带 Active 徽标，未命中的没有", () => {
    const ruleA = makeRule({ id: "rule-a", name: "Rule A" });
    const ruleB = makeRule({ id: "rule-b", name: "Rule B" });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [ruleA, ruleB] });
    host.ruleMatches = [
      { ruleId: "rule-a", ruleName: "Rule A", priority: 10, matched: true },
      { ruleId: "rule-b", ruleName: "Rule B", priority: 10, matched: false },
    ];
    const tab = makeTab(host);
    renderAll(tab);

    const rowA = __createdSettings.find((s) => s.name === "Rule A");
    const rowB = __createdSettings.find((s) => s.name === "Rule B");
    expect(rowA).toBeDefined();
    expect(rowB).toBeDefined();

    const badgesOf = (row: Setting | undefined): string[] => {
      const nameEl = row?.nameEl as unknown as {
        __children?: Array<{ __created?: Array<{ text: string }> }>;
      };
      return (nameEl?.__children ?? []).map((child) => child.__created?.[0]?.text ?? "");
    };
    expect(badgesOf(rowA)).toContain("Active");
    expect(badgesOf(rowB)).not.toContain("Active");
    expect(
      (rowA?.settingEl as unknown as { __classes?: string[] }).__classes,
    ).toContain("aw-rule-matched");
  });

  it("引擎警告在规则区顶部显示聚合提示", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    host.warnings = [
      'Conflict on plugin "obsidian-git": "Rule B" wants OFF, but "Rule A" (priority 10) wins',
    ];
    const tab = makeTab(host);
    renderAll(tab);

    expect(
      __created.some(
        (c) => c.cls === "aw-callout-title" && c.text.includes("1 rule warning(s)"),
      ),
    ).toBe(true);
  });

  it("默认新规则名用 sentence case", () => {
    expect(createDefaultRule().name).toBe("New rule");
  });
});
