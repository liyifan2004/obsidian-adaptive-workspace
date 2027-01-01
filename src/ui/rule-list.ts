import { ConfirmationModal, setIcon, type App, type Setting } from "obsidian";
import type { Rule } from "../types/rule";
import { createBadge } from "./ui-kit";

export interface RuleRowOptions {
  /**
   * Current match state of the rule: true / false once the rule has been
   * evaluated, null when unknown (e.g. the plugin is disabled).
   */
  matched: boolean | null;
  onToggle(rule: Rule, enabled: boolean): void;
  onEdit(rule: Rule): void;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

/**
 * Decorate a declarative list row with rule controls and the runtime status.
 *
 * The toggle means "this rule is enabled"; the status badge means "this rule
 * matches the current environment right now". They are deliberately distinct:
 * a rule can be enabled but not matching, or disabled altogether.
 */
export function decorateRuleRow(setting: Setting, rule: Rule, summary: string, options: RuleRowOptions): void {
  setting.settingEl.addClass("aw-rule-row");
  setting.settingEl.removeClass("aw-rule-matched");
  setting.settingEl.removeClass("aw-rule-disabled");
  setting.settingEl.removeClass("aw-tone-success");
  setting.descEl.addClass("aw-rule-summary");
  setting.descEl.setAttribute("title", summary);

  if (!rule.enabled) {
    setting.settingEl.addClass("aw-rule-disabled");
    createBadge(setting.nameEl, "Not enabled", "muted");
  } else if (options.matched === true) {
    setting.settingEl.addClass("aw-rule-matched");
    setting.settingEl.addClass("aw-tone-success");
    createBadge(setting.nameEl, "Matching now", "success");
    setting.setTooltip("This rule matches the current environment.");
  } else if (options.matched === false) {
    createBadge(setting.nameEl, "Not matching", "muted");
  }

  setting.addToggle((toggle) => {
    toggle.setValue(rule.enabled).onChange((value) => options.onToggle(rule, value));
  });
  setting.addExtraButton((button) => {
    button
      .setIcon("pencil")
      .setTooltip("Edit rule")
      .onClick(() => options.onEdit(rule));
  });

  // Obsidian renders the list reorder handle with `lucide-menu` (three equal
  // bars, reads like a menu). Swap it for grip-vertical once the framework has
  // appended the handle; the `.mod-drag-handle` class keeps drag working.
  queueMicrotask(() => {
    const handle = setting.settingEl.querySelector<HTMLElement>(".mod-drag-handle");
    if (handle) setIcon(handle, "grip-vertical");
  });
}

/** Medium-severity destructive confirmation with explicit consequences and a 10 s undo. */
export function confirmDeleteRule(app: App, rule: Rule, onConfirm: () => void): void {
  const conditions = plural(rule.conditions.length, "condition");
  const actions = plural(rule.actions.length, "action");
  new ConfirmationModal(app)
    .addClass("aw-delete-confirm")
    .addClass("aw-tone-error")
    .setTitle("Delete rule")
    .setContent(
      `Delete "${rule.name}"? It has ${conditions} and ${actions}. ` +
        "You can undo for 10 seconds from the notification.",
    )
    .addButton((button) =>
      button
        .setButtonText("Delete")
        .setDestructive()
        .setCta()
        .onClick(() => onConfirm()),
    )
    .addButton((button) => button.setButtonText("Cancel").setCancel().setInitialFocus())
    .open();
}
