import type { Rule } from "../types/rule";
import type { ActionRegistry } from "../actions/action-registry";
import type { ConditionRegistry } from "../conditions/condition-registry";
import { PLUGIN_ID } from "../config";

export interface RuleValidationResult {
  nameError: string | null;
  /** Parallel to rule.conditions — null when the row is valid. */
  conditionErrors: Array<string | null>;
  /** Parallel to rule.actions — null when the row is valid. */
  actionErrors: Array<string | null>;
  /** Cross-row problems shown in the bottom error block. */
  globalErrors: string[];
  valid: boolean;
}

/**
 * Validate a rule draft. Row errors use the same labels the editor shows
 * (never internal action type ids) so the message points at a visible control.
 */
export function validateRuleDraft(
  rule: Rule,
  conditions: ConditionRegistry,
  actions: ActionRegistry,
): RuleValidationResult {
  const nameError = rule.name.trim() ? null : "Enter a name for this rule.";

  const conditionErrors = rule.conditions.map((condition) => {
    if (!condition.type || !condition.property) {
      return "Choose a condition type and property.";
    }
    if (!conditions.get(condition.type)) {
      return "This condition type is not available. Remove it or choose another.";
    }
    return null;
  });

  const actionErrors = rule.actions.map((action) => {
    const def = actions.get(action.type);
    if (!def) {
      return "This action is not available. Remove it or choose another action.";
    }
    if (
      (action.type === "enablePlugin" || action.type === "disablePlugin") &&
      action.target === PLUGIN_ID
    ) {
      return "Adaptive Workspace cannot manage itself.";
    }
    if (!action.target) {
      const targetWord =
        def.targetKind === "plugin" ? "plugin" : def.targetKind === "command" ? "command" : "target";
      return `Choose a ${targetWord} for “${def.label}”.`;
    }
    return null;
  });

  const globalErrors: string[] = [];
  if (rule.conditions.length === 0) globalErrors.push("Add at least one condition.");
  if (rule.actions.length === 0) globalErrors.push("Add at least one action.");

  const valid =
    nameError === null &&
    globalErrors.length === 0 &&
    conditionErrors.every((e) => e === null) &&
    actionErrors.every((e) => e === null);

  return { nameError, conditionErrors, actionErrors, globalErrors, valid };
}
