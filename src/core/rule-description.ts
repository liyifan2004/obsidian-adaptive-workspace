import type { Operator } from "../types/condition";
import type { Rule } from "../types/rule";
import type { ActionRegistry } from "../actions/action-registry";
import type { ConditionRegistry, ConditionPropertyDef } from "../conditions/condition-registry";

export function operatorLabel(op: Operator): string {
  switch (op) {
    case "equals":
      return "=";
    case "notEquals":
      return "≠";
    case "gt":
      return ">";
    case "gte":
      return "≥";
    case "lt":
      return "<";
    case "lte":
      return "≤";
    default:
      return op;
  }
}

/** Human label of a condition property without repeating the type name. */
export function propertyLabel(typeLabel: string, property: ConditionPropertyDef | undefined, propertyKey: string): string {
  const label = property?.label ?? propertyKey;
  if (!typeLabel) return label;
  return label.toLowerCase().includes(typeLabel.toLowerCase())
    ? label
    : `${typeLabel} ${label}`;
}

/**
 * One-line rule summary: "Condition and Condition → Action, Action".
 * Uses plain words ("and" / "or") instead of + / OR, and never repeats the
 * condition type name ("Window Window width" → "Window width").
 */
export function summarizeRule(
  rule: Rule,
  conditions: ConditionRegistry,
  actions: ActionRegistry,
): string {
  const joiner = rule.conditionLogic === "OR" ? " or " : " and ";
  const condText = rule.conditions
    .map((condition) => {
      const def = conditions.get(condition.type);
      const property = def?.properties.find((p) => p.key === condition.property);
      const name = propertyLabel(def?.label ?? "", property, condition.property);
      const value = describeConditionValue(property, condition.value);
      return `${name} ${operatorLabel(condition.operator)} ${value}`;
    })
    .join(joiner);

  const actionText = rule.actions
    .map((action) => {
      const def = actions.get(action.type);
      return def ? def.describe(action) : "Unavailable action";
    })
    .join(", ");

  return `${condText || "Always"} → ${actionText || "No action"}`;
}

function describeConditionValue(property: ConditionPropertyDef | undefined, value: unknown): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (property?.kind === "enum") {
    const option = property.options?.find((o) => o.value === String(value));
    if (option) return option.label.toLowerCase();
  }
  return String(value);
}

/** Summary of a single condition, used by the "Test against current environment" preview. */
export function describeCondition(
  condition: Rule["conditions"][number],
  conditions: ConditionRegistry,
): string {
  const def = conditions.get(condition.type);
  const property = def?.properties.find((p) => p.key === condition.property);
  const name = propertyLabel(def?.label ?? "", property, condition.property);
  const value = describeConditionValue(property, condition.value);
  return `${name} ${operatorLabel(condition.operator)} ${value}`;
}
