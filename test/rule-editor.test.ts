import { beforeEach, describe, expect, it } from "vitest";
import { __created, __createdSettings, __icons, __resetCreated, makeStubElement } from "./mocks/obsidian";
import { RuleEditorModal, type RuleEditorHost } from "../src/ui/rule-editor";
import { ConditionRegistry } from "../src/conditions/condition-registry";
import { displayConditionDef } from "../src/conditions/display-condition";
import { windowConditionDef } from "../src/conditions/window-condition";
import { ActionRegistry } from "../src/actions/action-registry";
import { enablePluginActionDef, disablePluginActionDef } from "../src/actions/plugin-action";
import { executeCommandActionDef } from "../src/actions/command-action";
import type { Rule } from "../src/types/rule";

function makeHost(): RuleEditorHost {
  const conditions = new ConditionRegistry();
  conditions.register(displayConditionDef);
  conditions.register(windowConditionDef);
  const actions = new ActionRegistry();
  actions.register(enablePluginActionDef);
  actions.register(disablePluginActionDef);
  actions.register(executeCommandActionDef);
  return {
    conditionRegistry: conditions,
    actionRegistry: actions,
    listPlugins: () => [{ id: "example-plugin", name: "Example" }],
    listCommands: () => [
      { id: "workspace:new-tab", name: "New tab" },
      { id: "workspace:toggle-stacked-tabs", name: "Toggle stacked tabs" },
    ],
    testRule: () => ({ evaluated: false, conditionsMatched: false, conditions: [] }),
  };
}

function makeRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r1",
    name: "Rule A",
    enabled: true,
    conditions: [{ type: "display", property: "identity", operator: "equals", value: "external" }],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "example-plugin" }],
    priority: 10,
    ...overrides,
  };
}

beforeEach(() => {
  __createdSettings.length = 0;
  __resetCreated();
});

describe("RuleEditorModal", () => {
  it("条件与动作行用带表头的固定列网格；不再有 Priority 数字输入", () => {
    const modal = new RuleEditorModal({} as never, makeHost(), makeRule(), () => undefined);
    modal.onOpen();

    const names = __createdSettings.map((s) => s.name);
    expect(names).toContain("Rule name");
    expect(names).toContain("Conditions");
    expect(names).toContain("Actions");
    expect(names).not.toContain("Priority");

    for (const header of ["Type", "Property", "Operator", "Value", "Action", "Target"]) {
      expect(__created.some((c) => c.cls === "aw-grid-header-cell" && c.text === header)).toBe(true);
    }
    expect(__created.some((c) => c.text === "Plugin: example-plugin")).toBe(true);
    expect(__created.some((c) => c.text === "Test against current environment")).toBe(true);
  });

  it("校验失败时错误贴到对应控件上，动作错误用界面标签而不是内部 id", () => {
    const modal = new RuleEditorModal(
      {} as never,
      makeHost(),
      makeRule({ name: "", actions: [{ type: "enablePlugin", target: "" }] }),
      () => undefined,
    );
    modal.onOpen();
    const valid = (modal as unknown as { validate: () => boolean }).validate();

    expect(valid).toBe(false);
    expect(__created.some((c) => c.text === "Enter a name for this rule.")).toBe(true);
    expect(__created.some((c) => c.text === "Choose a plugin for “Enable plugin”.")).toBe(true);
    const nameRow = __createdSettings.find((s) => s.name === "Rule name");
    expect(
      (nameRow?.settingEl as unknown as { __classes: string[] }).__classes,
    ).toContain("aw-tone-error");
    expect(__created.some((c) => c.text.includes("enablePlugin"))).toBe(false);
    expect((modal.contentEl as unknown as { querySelector: (s: string) => unknown }).querySelector(".aw-row-invalid")).not.toBeNull();
    expect(__created.some((c) => c.cls.includes("aw-inline-error"))).toBe(true);
  });

  it("跨行错误（无条件 / 无动作）留在底部错误块", () => {
    const modal = new RuleEditorModal(
      {} as never,
      makeHost(),
      makeRule({ conditions: [], actions: [] }),
      () => undefined,
    );
    modal.onOpen();
    const valid = (modal as unknown as { validate: () => boolean }).validate();

    expect(valid).toBe(false);
    expect(__created.some((c) => c.text === "Add at least one condition.")).toBe(true);
    expect(__created.some((c) => c.text === "Add at least one action.")).toBe(true);
    expect(__created.some((c) => c.cls.includes("aw-tone-error"))).toBe(true);
  });

  it("命令动作把 Trigger 放到独立整行（不挤在列里），目标按钮用可换行文本", () => {
    const modal = new RuleEditorModal(
      {} as never,
      makeHost(),
      makeRule({ actions: [{ type: "executeCommand", target: "workspace:toggle-stacked-tabs" }] }),
      () => undefined,
    );
    modal.onOpen();

    expect(__created.some((c) => c.text === "Trigger" && c.cls === "aw-trigger-label")).toBe(true);
    expect(
      __created.some(
        (c) => c.text === "Command: workspace:toggle-stacked-tabs" && c.cls === "aw-target-button-label",
      ),
    ).toBe(true);
    // 默认 Trigger 是 run once：给正向确认（info），不能再说 "prefer the run-once trigger"
    expect(__created.some((c) => c.text.includes("This is a toggle command — it runs once when the rule activates."))).toBe(true);
    expect(__created.some((c) => c.cls.includes("aw-tone-info"))).toBe(true);
    expect(__created.some((c) => c.text.includes("prefer"))).toBe(false);
  });

  it("toggle 命令切到 onEvaluate 时才显示 warning 告警（与控件状态一致）", () => {
    const modal = new RuleEditorModal(
      {} as never,
      makeHost(),
      makeRule({
        actions: [
          { type: "executeCommand", target: "workspace:toggle-stacked-tabs", trigger: "onEvaluate" },
        ],
      }),
      () => undefined,
    );
    modal.onOpen();

    expect(
      __created.some((c) => c.text.includes("This toggle command runs on every matching evaluation")),
    ).toBe(true);
    expect(__created.some((c) => c.cls.includes("aw-tone-warning"))).toBe(true);
    expect(__created.some((c) => c.text.includes("it runs once"))).toBe(false);
  });

  it("移除条件 / 动作的按钮用 minus 图标，不占用整条规则删除（x）的语义", () => {
    const modal = new RuleEditorModal({} as never, makeHost(), makeRule(), () => undefined);
    modal.onOpen();
    expect(__icons).toContain("minus");
    expect(__icons).not.toContain("trash");
    expect(makeStubElement()).toBeTruthy();
  });
});
