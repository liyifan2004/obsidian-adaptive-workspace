import { describe, expect, it } from "vitest";
import { validateRuleDraft } from "../src/core/rule-validation";
import { ConditionRegistry } from "../src/conditions/condition-registry";
import { displayConditionDef } from "../src/conditions/display-condition";
import { windowConditionDef } from "../src/conditions/window-condition";
import { ActionRegistry } from "../src/actions/action-registry";
import { enablePluginActionDef, disablePluginActionDef } from "../src/actions/plugin-action";
import { executeCommandActionDef } from "../src/actions/command-action";
import type { Rule } from "../src/types/rule";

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

function rule(overrides: Partial<Rule> = {}): Rule {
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

describe("validateRuleDraft", () => {
  it("合法规则通过", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(rule(), conditions, actions);
    expect(result.valid).toBe(true);
    expect(result.nameError).toBeNull();
    expect(result.conditionErrors).toEqual([null]);
    expect(result.actionErrors).toEqual([null]);
    expect(result.globalErrors).toEqual([]);
  });

  it("动作缺目标时用界面上的动作名，不泄漏内部 type id", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(
      rule({ actions: [{ type: "enablePlugin", target: "" }] }),
      conditions,
      actions,
    );
    expect(result.valid).toBe(false);
    expect(result.actionErrors[0]).toBe("Choose a plugin for “Enable plugin”.");
    expect(result.actionErrors.join(" ")).not.toContain("enablePlugin");
    expect(result.actionErrors.join(" ")).not.toContain("has no target");
  });

  it("命令动作缺目标时提示选择命令", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(
      rule({ actions: [{ type: "executeCommand", target: "" }] }),
      conditions,
      actions,
    );
    expect(result.actionErrors[0]).toBe("Choose a command for “Execute command”.");
  });

  it("规则名、条件、动作的跨行错误分别归类", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(
      rule({ name: "  ", conditions: [], actions: [] }),
      conditions,
      actions,
    );
    expect(result.nameError).toBe("Enter a name for this rule.");
    expect(result.globalErrors).toEqual(["Add at least one condition.", "Add at least one action."]);
    expect(result.valid).toBe(false);
  });

  it("禁止管理自身时错误落在对应动作行", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(
      rule({ actions: [{ type: "disablePlugin", target: "adaptive-workspace" }] }),
      conditions,
      actions,
    );
    expect(result.actionErrors[0]).toBe("Adaptive Workspace cannot manage itself.");
  });

  it("未知动作与未知条件不暴露内部 id", () => {
    const { conditions, actions } = makeRegistries();
    const result = validateRuleDraft(
      rule({
        conditions: [{ type: "legacy", property: "x", operator: "equals", value: 1 }],
        actions: [
          { type: "legacyAction", target: "x" },
          { type: "enablePlugin", target: "adaptive-workspace" },
        ],
      }),
      conditions,
      actions,
    );
    expect(result.conditionErrors[0]).toContain("not available");
    expect(result.actionErrors[0]).toContain("not available");
    expect(result.actionErrors[0]).not.toContain("legacyAction");
  });
});
