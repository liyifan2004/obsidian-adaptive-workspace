import type { Rule } from "../types/rule";

export type MoveDirection = "up" | "down";

/**
 * Display / evaluation order of the rule list: priority descending, ties keep
 * their position in the rules array (stable sort — same tie-break as the
 * merge step in the rule engine, docs/adr/0006).
 */
export function orderedRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => b.priority - a.priority);
}

/**
 * Move a rule to a new position in the priority-ordered list (declarative
 * list drag-and-drop / Alt+Arrow). The list order IS the priority order: after
 * the move, priorities are reassigned from the sorted priority multiset so
 * display order and priority order stay identical, while ties are broken by
 * array position (docs/adr/0006).
 *
 * Returns the same array instance when nothing changes, so callers can skip
 * saving.
 */
export function reorderRules(rules: Rule[], oldIndex: number, newIndex: number): Rule[] {
  const ordered = orderedRules(rules);
  if (oldIndex < 0 || oldIndex >= ordered.length) return rules;
  const target = Math.max(0, Math.min(newIndex, ordered.length - 1));
  if (target === oldIndex) return rules;

  const priorities = ordered.map((rule) => rule.priority);
  const moved = ordered.splice(oldIndex, 1)[0];
  if (!moved) return rules;
  ordered.splice(target, 0, moved);

  return ordered.map((rule, index) => ({
    ...rule,
    priority: priorities[index] ?? rule.priority,
  }));
}

/**
 * Move a rule one step up or down in the priority-ordered list.
 * Returns the same array instance when nothing changes.
 */
export function moveRule(rules: Rule[], ruleId: string, direction: MoveDirection): Rule[] {
  const ordered = orderedRules(rules);
  const index = ordered.findIndex((rule) => rule.id === ruleId);
  if (index < 0) return rules;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ordered.length) return rules;
  return reorderRules(rules, index, target);
}
