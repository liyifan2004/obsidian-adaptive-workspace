import { beforeEach, describe, expect, it } from "vitest";
import {
  Setting,
  __confirmationModals,
  __created,
  __createdSettings,
  __icons,
  __notices,
  __resetCreated,
  makeStubElement,
} from "./mocks/obsidian";
import { AdaptiveSettingTab, createDefaultRule, type SettingsTabHost } from "../src/ui/settings-tab";
import { DEFAULT_SETTINGS, type Settings } from "../src/types/settings";
import type { Rule } from "../src/types/rule";
import type { RuleMatchInfo } from "../src/core/rule-engine";
import type { EvaluateRecord } from "../src/core/state-manager";
import { ConditionRegistry } from "../src/conditions/condition-registry";
import { displayConditionDef } from "../src/conditions/display-condition";
import { windowConditionDef } from "../src/conditions/window-condition";
import { ActionRegistry } from "../src/actions/action-registry";
import { enablePluginActionDef, disablePluginActionDef } from "../src/actions/plugin-action";
import { executeCommandActionDef } from "../src/actions/command-action";

/**
 * Settings tab (declarative path only, minAppVersion 1.13.0).
 *
 * Rules live in a declarative `type: "list"` definition (native empty state,
 * add button, drag handle, Delete key). Status badges separate "enabled" (the
 * toggle) from "matches the current environment" (the badge).
 */

interface HostStub extends SettingsTabHost {
  savedCount: number;
  evaluateCount: number;
  saveSucceeds: boolean;
  ruleMatches: RuleMatchInfo[];
  environmentSummary: string | null;
  warnings: string[];
  lastEvaluation: EvaluateRecord | null;
  openedRules: Rule[];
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
    lastEvaluation: null,
    openedRules: [],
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
        identity: "internal",
        detectionMethod: "heuristic-primary",
      },
    ],
    listPlugins: () => [],
    listCommands: () => [],
    conditionRegistry: conditions,
    actionRegistry: actions,
    openRuleEditor: (rule) => {
      host.openedRules.push(rule);
    },
    openDiagnostics: () => undefined,
    runEvaluateNow: () => {
      host.evaluateCount += 1;
    },
    refreshSettingsTab: () => undefined,
    getRuleMatches: () => host.ruleMatches,
    getEnvironmentSummary: () => host.environmentSummary,
    getEvaluationWarnings: () => host.warnings,
    getLastEvaluation: () => host.lastEvaluation,
  };
  return host;
}

function makeTab(host: HostStub) {
  const tab = new AdaptiveSettingTab({} as never, {} as never, host);
  tab.containerEl = makeStubElement();
  return tab;
}

interface AnyDefinition {
  type?: string;
  heading?: string;
  name?: string;
  desc?: string;
  id?: string;
  render?: (setting: Setting) => unknown;
  items?: AnyDefinition[];
  emptyState?: string;
  addItem?: { name: string; action: (el: HTMLElement) => void };
  onReorder?: (oldIndex: number, newIndex: number) => void;
  onDelete?: (index: number) => void;
}

function definitionsOf(tab: AdaptiveSettingTab): AnyDefinition[] {
  return tab.getSettingDefinitions() as unknown as AnyDefinition[];
}

function flattenItems(defs: AnyDefinition[]): AnyDefinition[] {
  const out: AnyDefinition[] = [];
  for (const def of defs) {
    if (def.type === "group" || def.type === "list") {
      out.push(...(def.items ?? []));
    } else {
      out.push(def);
    }
  }
  return out;
}

function renderAll(tab: AdaptiveSettingTab): void {
  for (const item of flattenItems(definitionsOf(tab))) {
    if (!item.render) continue;
    item.render(new Setting(makeStubElement()));
  }
}

function renderRulesList(tab: AdaptiveSettingTab): AnyDefinition {
  const list = definitionsOf(tab).find((def) => def.type === "list");
  if (!list) throw new Error("no list definition");
  return list;
}

function renderListItem(item: AnyDefinition): Setting {
  const setting = new Setting(makeStubElement());
  setting.setName(item.name ?? "");
  item.render?.(setting);
  return setting;
}

function badgesOf(row: Setting | undefined): string[] {
  const nameEl = row?.nameEl as unknown as {
    __children?: Array<{ __created?: Array<{ text: string; cls?: string }> }>;
  };
  return (nameEl?.__children ?? [])
    .flatMap((child) => child.__created ?? [])
    .filter((entry) => (entry.cls ?? "").includes("aw-badge"))
    .map((entry) => entry.text);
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

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  __createdSettings.length = 0;
  __confirmationModals.length = 0;
  __notices.length = 0;
  __resetCreated();
});

describe("声明式设置定义", () => {
  it("分组：开场说明并入首组；Plugin state 独立成组；含规则列表与诊断分组", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    const defs = definitionsOf(tab);
    expect(defs).toHaveLength(6);
    expect(defs.map((d) => d.type)).toEqual(["group", "group", "group", "group", "list", "group"]);
    expect(defs[0]?.heading).toBeUndefined();
    expect(defs[0]?.items?.map((i) => i.name)).toEqual(["About", "Run commands on startup"]);
    expect(defs[1]?.heading).toBe("Plugin state");
    expect(defs[1]?.items?.[0]?.name).toBe("Enable adaptive workspace");
    expect(defs[2]?.heading).toBe("Display identity");
    expect(defs[3]?.heading).toBe("Rules");
  });

  it("Plugin state 组把数据后果渲染为 warning 警示（图标 + 语气），不是普通说明文字", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const group = definitionsOf(tab).find((d) => d.heading === "Plugin state");
    const setting = new Setting(makeStubElement());
    group?.items?.[0]?.render?.(setting);

    expect(__icons).toContain("alert-triangle");
    expect(__created.some((c) => c.cls.includes("aw-callout") && c.cls.includes("aw-tone-warning"))).toBe(
      true,
    );
    expect(
      __created.some((c) => c.text.includes("never restored on disable or uninstall")),
    ).toBe(true);
  });

  it("分组标题不含插件名，也不含 settings / options / general", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);

    const groups = definitionsOf(tab).filter((d) => d.heading);
    for (const group of groups) {
      const h = group.heading ?? "";
      expect(h).not.toMatch(/adaptive workspace/i);
      expect(h).not.toMatch(/\bsettings\b/i);
      expect(h).not.toMatch(/\boptions\b/i);
      expect(h).not.toMatch(/\bgeneral\b/i);
    }
  });

  it("每一项的 render 都返回 undefined（不能返回 Setting 对象）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    const tab = makeTab(host);
    const items = flattenItems(definitionsOf(tab));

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
    const items = flattenItems(definitionsOf(tab));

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
    expect(hits[0]?.cls).toContain("aw-intro");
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

  it("notifyEvaluation 每次都更新「上次评估」内联状态（即使签名没变）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const diagnostics = flattenItems(definitionsOf(tab)).find((i) => i.name === "Diagnostics");
    const setting = new Setting(makeStubElement());
    diagnostics?.render?.(setting);
    const statusEl = (
      tab as unknown as { evaluateStatusEl: { __text?: string } | null }
    ).evaluateStatusEl;
    expect(statusEl?.__text).toBe("Not evaluated yet.");

    host.lastEvaluation = {
      time: Date.now(),
      matchedRuleIds: ["rule-a"],
      pluginActions: [],
      commandActions: [],
      warnings: [],
      errors: [],
    };
    tab.notifyEvaluation();
    expect(statusEl?.__text).toContain("Last evaluation:");
    expect(statusEl?.__text).toContain("1 matched");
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

describe("规则区状态与警告", () => {
  it("环境摘要与警告 callout 在列表之前的 Rules 组里，按钮真的能打开诊断", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    host.warnings = [
      'Conflict on plugin "obsidian-git": "Rule B" wants OFF, but "Rule A" (priority 10) wins',
    ];
    const tab = makeTab(host);
    const rulesGroup = definitionsOf(tab).find((d) => d.heading === "Rules");
    const setting = new Setting(makeStubElement());
    rulesGroup?.items?.[0]?.render?.(setting);

    expect(__created.some((c) => c.cls === "aw-env-summary" && c.text.includes("Current environment:"))).toBe(
      true,
    );
    expect(__created.some((c) => c.cls.includes("aw-callout") && c.cls.includes("aw-tone-warning"))).toBe(
      true,
    );
    expect(__created.some((c) => c.text.includes("1 rule warning"))).toBe(true);
    expect(__icons).toContain("alert-triangle");
    expect(__created.some((c) => c.text === "Open diagnostics" && c.cls.includes("aw-callout-action"))).toBe(
      true,
    );
    expect(__created.some((c) => c.text.includes("⚠"))).toBe(false);
  });

  it("规则状态块不再生成带按钮的占位 Setting 行（新增入口在原生 list 头部）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    const tab = makeTab(host);
    const rulesGroup = definitionsOf(tab).find((d) => d.heading === "Rules");
    rulesGroup?.items?.[0]?.render?.(new Setting(makeStubElement()));

    expect(__createdSettings.filter((s) => s.controls.includes("button"))).toHaveLength(0);
  });
});

describe("规则声明式列表", () => {
  it("用原生 list：onReorder / onDelete 齐全，空规则时列表隐藏；不再有裸 + addItem", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const list = renderRulesList(tab);

    expect(list.emptyState).toBeDefined();
    expect(__created.some((c) => c.text.includes("No rules yet"))).toBe(true);
    expect(__icons).toContain("list-plus");
    expect((list as unknown as { addItem?: unknown }).addItem).toBeUndefined();
    expect(typeof list.onReorder).toBe("function");
    expect(typeof list.onDelete).toBe("function");
    expect((list as unknown as { visible?: boolean }).visible).toBe(false);
  });

  it("没有规则时在 Rules 组里显示带图标的空态与显式 New rule 按钮（点击打开编辑器）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const rulesGroup = definitionsOf(tab).find((d) => d.heading === "Rules");
    const setting = new Setting(makeStubElement());
    rulesGroup?.items?.[0]?.render?.(setting);

    expect(__icons).toContain("list-plus");
    expect(__created.some((c) => c.text.includes("No rules yet"))).toBe(true);
    expect(
      __created.some((c) => c.tag === "button" && c.text === "New rule" && c.cls.includes("aw-new-rule-button")),
    ).toBe(true);

    const button = (
      setting.settingEl as unknown as { querySelector: (s: string) => { __trigger?: (t: string) => void } | null }
    ).querySelector(".aw-new-rule-button");
    button?.__trigger?.("click");
    expect(host.openedRules).toHaveLength(1);
  });

  it("有规则时列表可见", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    const tab = makeTab(host);
    expect((renderRulesList(tab) as unknown as { visible?: boolean }).visible).toBe(true);
  });

  it("拖拽手柄图标从默认的 lucide-menu 改写为 grip-vertical", async () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    const tab = makeTab(host);
    const item = renderRulesList(tab).items?.[0];
    const setting = new Setting(makeStubElement());
    setting.setName(item?.name ?? "");
    (setting.settingEl as unknown as { createDiv: (opts: { cls: string }) => unknown }).createDiv({
      cls: "clickable-icon extra-setting-button mod-drag-handle",
    });
    __icons.length = 0;
    item?.render?.(setting);
    await Promise.resolve();
    expect(__icons).toContain("grip-vertical");
  });

  it("列表项按优先级从高到低排列，每行有开关与编辑按钮", () => {
    const low = makeRule({ id: "low", name: "Low", priority: 0 });
    const high = makeRule({ id: "high", name: "High", priority: 30 });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [low, high] });
    const tab = makeTab(host);
    const list = renderRulesList(tab);
    const items = list.items ?? [];

    expect(items.map((i) => i.name)).toEqual(["High", "Low"]);
    const row = renderListItem(items[0] ?? {});
    expect(row.controls).toContain("toggle");
    expect(row.controls).toContain("extraButton");
    expect(__icons).toContain("pencil");
    expect(__icons).not.toContain("arrow-up");
  });

  it("有规则时状态区显示同一个 New rule 文字按钮，新增规则追加到末尾（优先级低于现有全部规则）", () => {
    const host = makeHost({
      ...DEFAULT_SETTINGS,
      rules: [makeRule({ id: "a", priority: 30 }), makeRule({ id: "b", priority: 10 })],
    });
    const tab = makeTab(host);
    const rulesGroup = definitionsOf(tab).find((d) => d.heading === "Rules");
    const setting = new Setting(makeStubElement());
    rulesGroup?.items?.[0]?.render?.(setting);

    expect(
      __created.some((c) => c.tag === "button" && c.text === "New rule" && c.cls.includes("aw-new-rule-button")),
    ).toBe(true);
    const button = (
      setting.settingEl as unknown as { querySelector: (s: string) => { __trigger?: (t: string) => void } | null }
    ).querySelector(".aw-new-rule-button");
    button?.__trigger?.("click");

    expect(host.openedRules).toHaveLength(1);
    expect(host.openedRules[0]?.priority).toBe(9);
  });

  it("没有规则时新规则使用默认优先级", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const rulesGroup = definitionsOf(tab).find((d) => d.heading === "Rules");
    const setting = new Setting(makeStubElement());
    rulesGroup?.items?.[0]?.render?.(setting);
    const button = (
      setting.settingEl as unknown as { querySelector: (s: string) => { __trigger?: (t: string) => void } | null }
    ).querySelector(".aw-new-rule-button");
    button?.__trigger?.("click");

    expect(host.openedRules[0]?.priority).toBe(10);
  });

  it("命中徽章与开关语义拆开：Matching now / Not matching / Not enabled", () => {
    const ruleA = makeRule({ id: "rule-a", name: "Rule A" });
    const ruleB = makeRule({ id: "rule-b", name: "Rule B" });
    const ruleC = makeRule({ id: "rule-c", name: "Rule C", enabled: false });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [ruleA, ruleB, ruleC] });
    host.ruleMatches = [
      { ruleId: "rule-a", ruleName: "Rule A", priority: 10, enabled: true, matched: true },
      { ruleId: "rule-b", ruleName: "Rule B", priority: 10, enabled: true, matched: false },
      { ruleId: "rule-c", ruleName: "Rule C", priority: 10, enabled: false, matched: false },
    ];
    const tab = makeTab(host);
    const items = renderRulesList(tab).items ?? [];

    const rowA = renderListItem(items.find((i) => i.name === "Rule A") ?? {});
    const rowB = renderListItem(items.find((i) => i.name === "Rule B") ?? {});
    const rowC = renderListItem(items.find((i) => i.name === "Rule C") ?? {});

    expect(badgesOf(rowA)).toContain("Matching now");
    expect(badgesOf(rowA)).not.toContain("Active");
    expect(badgesOf(rowA).some((t) => /^P\d+$/.test(t))).toBe(false);
    expect(
      (rowA.settingEl as unknown as { __classes: string[] }).__classes,
    ).toEqual(expect.arrayContaining(["aw-rule-matched", "aw-tone-success"]));

    expect(badgesOf(rowB)).toContain("Not matching");
    expect((rowB.settingEl as unknown as { __classes: string[] }).__classes).not.toContain(
      "aw-rule-matched",
    );

    expect(badgesOf(rowC)).toContain("Not enabled");
    expect((rowC.settingEl as unknown as { __classes: string[] }).__classes).toContain(
      "aw-rule-disabled",
    );
  });

  it("未命中与未启用的徽章都用弱化语气（不用 success）", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [makeRule()] });
    host.ruleMatches = [
      { ruleId: "rule-a", ruleName: "Rule A", priority: 10, enabled: true, matched: false },
    ];
    const tab = makeTab(host);
    const row = renderListItem(renderRulesList(tab).items?.[0] ?? {});
    const nameEl = row.nameEl as unknown as {
      __children?: Array<{ __created?: Array<{ cls?: string }> }>;
    };
    const badgeClasses = (nameEl.__children ?? [])
      .flatMap((child) => child.__created ?? [])
      .map((entry) => entry.cls ?? "")
      .filter((cls) => cls.includes("aw-badge"));
    expect(badgeClasses.some((cls) => cls.includes("aw-badge-success"))).toBe(false);
  });

  it("拖拽重排保存新顺序并立即重新评估", async () => {
    const a = makeRule({ id: "a", name: "A", priority: 30 });
    const b = makeRule({ id: "b", name: "B", priority: 10 });
    const c = makeRule({ id: "c", name: "C", priority: 0 });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [a, b, c] });
    const tab = makeTab(host);
    let updateCalls = 0;
    tab.update = () => {
      updateCalls += 1;
    };

    renderRulesList(tab).onReorder?.(2, 0);
    await flush();

    expect(host.pluginSettings.rules.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(host.pluginSettings.rules.map((r) => r.priority)).toEqual([30, 10, 0]);
    expect(host.savedCount).toBe(1);
    expect(host.evaluateCount).toBe(1);
    expect(updateCalls).toBe(1);
  });

  it("重排保存失败时回滚顺序", async () => {
    const a = makeRule({ id: "a", name: "A", priority: 30 });
    const b = makeRule({ id: "b", name: "B", priority: 10 });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [a, b] });
    host.saveSucceeds = false;
    const tab = makeTab(host);

    renderRulesList(tab).onReorder?.(0, 1);
    await flush();

    expect(host.pluginSettings.rules.map((r) => r.id)).toEqual(["a", "b"]);
    expect(host.evaluateCount).toBe(0);
  });

  it("删除先弹确认框（写清后果、10 秒撤销、焦点在取消），确认后可撤销恢复", async () => {
    const rule = makeRule({ id: "rule-a", name: "Rule A" });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [rule] });
    const tab = makeTab(host);

    renderRulesList(tab).onDelete?.(0);
    await flush();
    expect(__confirmationModals).toHaveLength(1);
    const modal = __confirmationModals[0];
    expect(modal?.title).toBe("Delete rule");
    expect(
      (modal?.modalEl as unknown as { __classes: string[] }).__classes,
    ).toEqual(expect.arrayContaining(["aw-delete-confirm", "aw-tone-error"]));
    expect(modal?.content).toBe(
      'Delete "Rule A"? It has 1 condition and 1 action. You can undo for 10 seconds from the notification.',
    );
    const deleteButton = modal?.buttons.find((b) => b.text === "Delete");
    const cancelButton = modal?.buttons.find((b) => b.text === "Cancel");
    expect(deleteButton?.destructive).toBe(true);
    expect(deleteButton?.cta).toBe(true);
    expect(cancelButton?.cancel).toBe(true);
    expect(cancelButton?.initialFocus).toBe(true);

    deleteButton?.onClick?.();
    await flush();
    expect(host.pluginSettings.rules).toHaveLength(0);
    expect(host.savedCount).toBe(1);
    expect(__notices).toHaveLength(1);
    expect(__created.some((c) => c.text === "Rule deleted. Undo within 10 seconds.")).toBe(true);
    expect(__created.some((c) => c.text === "Undo" && c.cls.includes("aw-undo-button"))).toBe(true);

    const undoButton = __notices[0]?.messageEl.querySelector(".aw-undo-button") as
      | { __trigger?: (type: string) => void }
      | null;
    undoButton?.__trigger?.("click");
    await flush();
    expect(host.pluginSettings.rules.map((r) => r.id)).toEqual(["rule-a"]);
  });

  it("确认框复数文案写对 2 conditions and 1 action", async () => {
    const rule = makeRule({
      conditions: [
        { type: "display", property: "identity", operator: "equals", value: "external" },
        { type: "window", property: "state", operator: "equals", value: "maximized" },
      ],
    });
    const host = makeHost({ ...DEFAULT_SETTINGS, rules: [rule] });
    const tab = makeTab(host);

    renderRulesList(tab).onDelete?.(0);
    await flush();
    expect(__confirmationModals[0]?.content).toContain("It has 2 conditions and 1 action.");
  });
});

describe("显示器身份行", () => {
  it("显示当前解析值徽章与检测方式，警告用 lucide 图标和 warning 语气", () => {
    const host = makeHost({ ...DEFAULT_SETTINGS });
    const tab = makeTab(host);
    const displayItem = flattenItems(definitionsOf(tab)).find((i) => i.name === "Display identity");
    displayItem?.render?.(new Setting(makeStubElement()));

    expect(__icons).toContain("alert-triangle");
    expect(__created.some((c) => c.text === "Unverified display detection")).toBe(true);
    expect(__created.some((c) => c.text === "internal (unverified)" && c.cls.includes("aw-badge-warning"))).toBe(
      true,
    );
    expect(
      __created.some(
        (c) =>
          c.cls.includes("setting-item-description") &&
          c.text.includes("detection: heuristic (unverified)"),
      ) || __createdSettings.some((s) => (s.desc ?? "").includes("detection: heuristic (unverified)")),
    ).toBe(true);
    expect(__created.some((c) => c.text.includes("⚠"))).toBe(false);
  });
});

describe("默认新规则", () => {
  it("默认新规则名用 sentence case", () => {
    expect(createDefaultRule().name).toBe("New rule");
  });
});
