import { describe, expect, it } from "vitest";
import { moveRule, orderedRules, reorderRules } from "../src/utils/rule-order";
import type { Rule } from "../src/types/rule";

function rule(id: string, priority: number): Rule {
  return {
    id,
    name: id,
    enabled: true,
    conditions: [{ type: "display", property: "identity", operator: "equals", value: "external" }],
    conditionLogic: "AND",
    actions: [{ type: "enablePlugin", target: "p" }],
    priority,
  };
}

describe("reorderRules", () => {
  it("把规则拖到新位置，并让显示顺序与优先级顺序一致", () => {
    const rules = [rule("a", 30), rule("b", 10), rule("c", 0)];
    const next = reorderRules(rules, 2, 0);
    expect(next.map((r) => [r.id, r.priority])).toEqual([
      ["c", 30],
      ["a", 10],
      ["b", 0],
    ]);
  });

  it("拖到末尾同样交换优先级槽位", () => {
    const rules = [rule("a", 30), rule("b", 10), rule("c", 0)];
    const next = reorderRules(rules, 0, 2);
    expect(next.map((r) => [r.id, r.priority])).toEqual([
      ["b", 30],
      ["c", 10],
      ["a", 0],
    ]);
  });

  it("同优先级时只改数组平局顺序，优先级保持不变", () => {
    const rules = [rule("a", 10), rule("b", 10), rule("c", 10)];
    const next = reorderRules(rules, 2, 0);
    expect(next.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(next.map((r) => r.priority)).toEqual([10, 10, 10]);
    expect(orderedRules(next).map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  it("越界或无变化时返回同一个数组实例，调用方可跳过保存", () => {
    const rules = [rule("a", 10), rule("b", 5)];
    expect(reorderRules(rules, 0, 0)).toBe(rules);
    expect(reorderRules(rules, -1, 0)).toBe(rules);
    expect(reorderRules(rules, 5, 0)).toBe(rules);
  });

  it("不修改输入数组或规则对象", () => {
    const rules = [rule("a", 10), rule("b", 5)];
    const next = reorderRules(rules, 0, 1);
    expect(rules.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rules.map((r) => r.priority)).toEqual([10, 5]);
    expect(next).not.toBe(rules);
  });

  it("moveRule 仍然保持既有行为（作为 reorderRules 的包装）", () => {
    const rules = [rule("a", 10), rule("b", 5), rule("c", 1)];
    expect(moveRule(rules, "b", "up").map((r) => [r.id, r.priority])).toEqual([
      ["b", 10],
      ["a", 5],
      ["c", 1],
    ]);
    expect(moveRule(rules, "a", "up")).toBe(rules);
  });
});
