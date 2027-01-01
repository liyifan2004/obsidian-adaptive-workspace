import { describe, expect, it } from "vitest";
import { summarizeRule } from "../src/core/rule-description";
import { evaluateRules, testRuleAgainstState } from "../src/core/rule-engine";
import { ConditionRegistry } from "../src/conditions/condition-registry";
import { displayConditionDef } from "../src/conditions/display-condition";
import { windowConditionDef } from "../src/conditions/window-condition";
import { ActionRegistry } from "../src/actions/action-registry";
import { enablePluginActionDef, disablePluginActionDef } from "../src/actions/plugin-action";
import { executeCommandActionDef } from "../src/actions/command-action";
import type { Rule } from "../src/types/rule";
import { makeState } from "./helpers";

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
    name: "Rule",
    enabled: true,
    conditions: [{ type: "display", property: "identity", operator: "equals", value: "external" }],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "example-plugin" }],
    priority: 10,
    ...overrides,
  };
}

describe("summarizeRule", () => {
  it("条件类型名不重复（Window width 不再写成 Window Window width）", () => {
    const { conditions, actions } = makeRegistries();
    const text = summarizeRule(
      rule({
        conditions: [{ type: "window", property: "width", operator: "gte", value: 1 }],
      }),
      conditions,
      actions,
    );
    expect(text).toBe("Window width (px) ≥ 1 → Enable plugin example-plugin");
    expect(text).not.toContain("Window Window");
  });

  it("Window state 也不重复，枚举值用界面标签", () => {
    const { conditions, actions } = makeRegistries();
    const text = summarizeRule(
      rule({
        conditions: [{ type: "window", property: "state", operator: "notEquals", value: "minimized" }],
      }),
      conditions,
      actions,
    );
    expect(text).toBe("Window state ≠ minimized → Enable plugin example-plugin");
  });

  it("Display 属性保留类型前缀", () => {
    const { conditions, actions } = makeRegistries();
    const text = summarizeRule(rule(), conditions, actions);
    expect(text).toBe("Display Identity = external display → Enable plugin example-plugin");
  });

  it("条件之间用 and / or 而不是 + / OR", () => {
    const { conditions, actions } = makeRegistries();
    const andText = summarizeRule(
      rule({
        conditions: [
          { type: "window", property: "width", operator: "gte", value: 1 },
          { type: "display", property: "width", operator: "gte", value: 1 },
        ],
      }),
      conditions,
      actions,
    );
    expect(andText).toContain(" and ");
    expect(andText).not.toContain(" + ");
    expect(andText).not.toContain("OR");

    const orText = summarizeRule(
      rule({
        conditionLogic: "OR",
        conditions: [
          { type: "window", property: "width", operator: "gte", value: 1 },
          { type: "window", property: "height", operator: "gte", value: 1 },
        ],
      }),
      conditions,
      actions,
    );
    expect(orText).toContain(" or ");
  });
});

describe("testRuleAgainstState（编辑器试运行）", () => {
  it("返回每个条件是否满足以及当前实际值", () => {
    const { conditions } = makeRegistries();
    const state = makeState();
    const result = testRuleAgainstState(
      rule({
        conditions: [
          { type: "display", property: "identity", operator: "equals", value: "internal" },
          { type: "window", property: "state", operator: "equals", value: "maximized" },
        ],
      }),
      state,
      conditions,
    );
    expect(result.evaluated).toBe(true);
    expect(result.conditionsMatched).toBe(false);
    expect(result.conditions[0]).toMatchObject({ met: true, actual: "internal" });
    expect(result.conditions[1]).toMatchObject({ met: false, actual: "normal" });
  });
});

describe("RuleMatchInfo.enabled", () => {
  it("被禁用的规则标记 enabled=false 且 matched=false", () => {
    const { conditions, actions } = makeRegistries();
    const result = evaluateRules(
      [rule({ id: "disabled", enabled: false }), rule({ id: "on", name: "On" })],
      makeState(),
      conditions,
      actions,
    );
    const disabled = result.ruleMatches.find((m) => m.ruleId === "disabled");
    expect(disabled).toEqual({
      ruleId: "disabled",
      ruleName: "Rule",
      priority: 10,
      enabled: false,
      matched: false,
    });
  });
});
