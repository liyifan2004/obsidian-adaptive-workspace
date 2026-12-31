import { ConfirmationModal, Setting, type App } from "obsidian";
import type { Rule } from "../types/rule";
import type { ConditionRegistry } from "../conditions/condition-registry";
import type { ActionRegistry } from "../actions/action-registry";
import type { Operator } from "../types/condition";
import type { MoveDirection } from "../utils/rule-order";

export interface RuleListCallbacks {
  onEdit(rule: Rule): void;
  onToggle(rule: Rule, enabled: boolean): void;
  onDelete(rule: Rule): void;
  onMove(rule: Rule, direction: MoveDirection): void;
  /**
   * Current match state of a rule: true / false once the rule has been
   * evaluated, null when unknown (e.g. the plugin is disabled).
   */
  matched(ruleId: string): boolean | null;
}

function operatorLabel(op: Operator): string {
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

export function summarizeRule(
  rule: Rule,
  conditions: ConditionRegistry,
  actions: ActionRegistry,
): string {
  const condText = rule.conditions
    .map((c) => {
      const def = conditions.get(c.type);
      const prop = def?.properties.find((p) => p.key === c.property);
      return `${def?.label ?? c.type} ${prop?.label ?? c.property} ${operatorLabel(c.operator)} ${String(c.value)}`;
    })
    .join(rule.conditionLogic === "OR" ? " OR " : " + ");

  const actionText = rule.actions
    .map((a) => {
      const def = actions.get(a.type);
      return def ? def.describe(a) : `unknown(${a.type})`;
    })
    .join(", ");

  return `${condText || "(always)"} → ${actionText || "(no action)"}`;
}

export function renderRuleList(
  app: App,
  container: HTMLElement,
  rules: Rule[],
  conditions: ConditionRegistry,
  actions: ActionRegistry,
  callbacks: RuleListCallbacks,
): void {
  container.empty();
  if (rules.length === 0) {
    container.createDiv({
      cls: "aw-empty",
      text: "No rules yet. Create one to adapt your workspace automatically.",
    });
    return;
  }
  const sorted = [...rules].sort((a, b) => b.priority - a.priority);
  sorted.forEach((rule, index) => {
    const setting = new Setting(container).setName(rule.name).setDesc(summarizeRule(rule, conditions, actions));

    setting.nameEl.createSpan({
      text: `P${rule.priority}`,
      cls: "aw-badge aw-badge-priority",
    });
    if (callbacks.matched(rule.id) === true) {
      setting.settingEl.addClass("aw-rule-matched");
      setting.nameEl.createSpan({
        text: "Active",
        cls: "aw-badge aw-badge-active",
      });
      setting.setTooltip("Matches the current environment.");
    }

    setting.addToggle((t) => {
      t.setValue(rule.enabled).onChange((v) => callbacks.onToggle(rule, v));
    });
    setting.addExtraButton((b) => {
      b.setIcon("arrow-up").setTooltip("Move up (raise priority)");
      b.setDisabled(index === 0);
      b.onClick(() => callbacks.onMove(rule, "up"));
    });
    setting.addExtraButton((b) => {
      b.setIcon("arrow-down").setTooltip("Move down (lower priority)");
      b.setDisabled(index === sorted.length - 1);
      b.onClick(() => callbacks.onMove(rule, "down"));
    });
    setting.addExtraButton((b) => {
      b.setIcon("pencil");
      b.setTooltip("Edit rule");
      b.onClick(() => callbacks.onEdit(rule));
    });
    setting.addExtraButton((b) => {
      b.setIcon("trash");
      b.setTooltip("Delete rule");
      b.onClick(() => {
        new ConfirmationModal(app)
          .setTitle("Delete rule")
          .setContent(
            `Delete rule "${rule.name}"? ` +
              `Its ${rule.conditions.length} condition(s) and ` +
              `${rule.actions.length} action(s) will be removed. You can undo this right after.`,
          )
          .addButton((btn) =>
            btn
              .setButtonText("Delete")
              .setDestructive()
              .setCta()
              .onClick(() => {
                callbacks.onDelete(rule);
              }),
          )
          .addCancelButton("Cancel")
          .open();
      });
    });
  });
}
