import {
  DropdownComponent,
  ExtraButtonComponent,
  Modal,
  Setting,
  TextComponent,
  type App,
} from "obsidian";
import type { Action, ActionTrigger } from "../types/action";
import type { Condition, Operator } from "../types/condition";
import type { Rule } from "../types/rule";
import type { ActionRegistry } from "../actions/action-registry";
import type {
  ConditionPropertyDef,
  ConditionRegistry,
} from "../conditions/condition-registry";
import type { CommandLike, PluginManifestLike } from "../core/internal-api";
import type { RuleTestResult } from "../core/rule-engine";
import { validateRuleDraft, type RuleValidationResult } from "../core/rule-validation";
import { CommandSuggestModal, PluginSuggestModal } from "./pickers";
import { isLikelyToggleCommand } from "../actions/command-action";
import { createCallout, createIcon, createInlineError, setFieldError } from "./ui-kit";

export interface RuleEditorHost {
  conditionRegistry: ConditionRegistry;
  actionRegistry: ActionRegistry;
  listPlugins(): PluginManifestLike[];
  listCommands(): CommandLike[];
  /** Evaluate the draft against the last environment snapshot (no side effects). */
  testRule(rule: Rule): RuleTestResult;
}

function cloneRule(rule: Rule): Rule {
  return {
    ...rule,
    conditions: rule.conditions.map((c) => ({ ...c })),
    actions: rule.actions.map((a) => ({ ...a })),
  };
}

function operatorLabel(op: Operator): string {
  switch (op) {
    case "equals":
      return "equals";
    case "notEquals":
      return "not equals";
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

function setDropdownTitle(dropdown: DropdownComponent, title: string): void {
  dropdown.selectEl.setAttribute("title", title);
}

/**
 * Schema-driven rule editor: condition/action rows are rendered from the
 * registry definitions, so new condition types never require rewriting this
 * modal (architecture requirement).
 *
 * Condition and action rows are fixed-column grids with headers so several
 * rows line up vertically; validation errors are attached to the row they
 * belong to, and the bottom block keeps only cross-row errors.
 */
export class RuleEditorModal extends Modal {
  private readonly draft: Rule;
  private nameSetting: Setting | null = null;
  private nameInput: HTMLInputElement | null = null;
  private conditionsEl!: HTMLElement;
  private actionsEl!: HTMLElement;
  private errorEl!: HTMLElement;
  private testResultEl!: HTMLElement;
  private validation: RuleValidationResult | null = null;

  constructor(
    app: App,
    private readonly host: RuleEditorHost,
    rule: Rule,
    private readonly onSave: (rule: Rule) => void,
  ) {
    super(app);
    this.draft = cloneRule(rule);
    this.modalEl.addClass("aw-rule-editor");
  }

  override onOpen(): void {
    super.onOpen();
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("Edit rule");

    this.nameSetting = new Setting(contentEl)
      .setClass("aw-field-row")
      .setName("Rule name")
      .addText((t) => {
        this.nameInput = t.inputEl;
        t.inputEl.addClass("aw-rule-name-input");
        t.setValue(this.draft.name).onChange((v) => {
          this.draft.name = v;
          if (this.nameSetting && v.trim()) setFieldError(this.nameSetting, null);
        });
      });

    new Setting(contentEl)
      .setName("Condition logic")
      .setDesc("All conditions must hold (and) or any condition (or).")
      .addDropdown((d) => {
        d.addOption("AND", "And — all conditions");
        d.addOption("OR", "Or — any condition");
        d.setValue(this.draft.conditionLogic).onChange((v) => {
          this.draft.conditionLogic = v === "OR" ? "OR" : "AND";
        });
      });

    new Setting(contentEl)
      .setName("Conditions")
      .setHeading()
      .addButton((b) =>
        b.setButtonText("Add condition").onClick(() => {
          const def = this.host.conditionRegistry.all()[0];
          if (!def) return;
          const prop = def.properties[0];
          if (!prop) return;
          this.draft.conditions.push(defaultCondition(def.type, prop));
          this.renderConditions();
        }),
      );
    this.renderColumnHeader(contentEl, "aw-cond-grid", ["Type", "Property", "Operator", "Value", ""]);
    this.conditionsEl = contentEl.createDiv({ cls: "aw-rows" });

    new Setting(contentEl)
      .setName("Actions")
      .setHeading()
      .addButton((b) =>
        b.setButtonText("Add action").onClick(() => {
          const def = this.host.actionRegistry.all()[0];
          if (!def) return;
          this.draft.actions.push({ type: def.type, target: "" });
          this.renderActions();
        }),
      );
    this.renderColumnHeader(contentEl, "aw-action-grid", ["Action", "Target", ""]);
    this.actionsEl = contentEl.createDiv({ cls: "aw-rows" });

    new Setting(contentEl).setName("Enabled").addToggle((t) => {
      t.setValue(this.draft.enabled).onChange((v) => {
        this.draft.enabled = v;
      });
    });

    const testRow = contentEl.createDiv({ cls: "aw-editor-test-row" });
    const testButton = testRow.createEl("button", {
      text: "Test against current environment",
      cls: "aw-text-button aw-test-button",
      attr: { type: "button" },
    });
    testButton.addEventListener("click", () => this.runTest());
    this.testResultEl = contentEl.createDiv({ cls: "aw-test-result" });

    this.errorEl = contentEl.createDiv({ cls: "aw-error" });
    this.errorEl.setAttribute("role", "alert");
    this.errorEl.setAttribute("aria-live", "polite");

    const buttonRow = contentEl.createDiv({ cls: "modal-button-container" });
    const saveButton = buttonRow.createEl("button", {
      text: "Save",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    saveButton.addEventListener("click", () => {
      if (this.validate()) {
        this.onSave(this.draft);
        this.close();
      }
    });
    const cancelButton = buttonRow.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelButton.addEventListener("click", () => this.close());

    this.renderConditions();
    this.renderActions();
  }

  override onClose(): void {
    super.onClose();
    this.contentEl.empty();
  }

  private renderColumnHeader(parent: HTMLElement, gridClass: string, labels: string[]): void {
    const header = parent.createDiv({ cls: `aw-editor-grid ${gridClass} aw-grid-header` });
    for (const label of labels) {
      header.createSpan({ text: label, cls: "aw-grid-header-cell" });
    }
  }

  /* ---------------- conditions ---------------- */

  private renderConditions(): void {
    this.conditionsEl.empty();
    this.draft.conditions.forEach((condition, index) => {
      const row = this.conditionsEl.createDiv({ cls: "aw-row" });
      const error = this.validation?.conditionErrors[index] ?? null;
      if (error) {
        row.addClass("aw-row-invalid");
        row.setAttribute("aria-invalid", "true");
      }
      this.renderConditionRow(row, condition);
      if (error) createInlineError(row, error);
    });
  }

  private renderConditionRow(row: HTMLElement, condition: Condition): void {
    row.empty();
    const grid = row.createDiv({ cls: "aw-editor-grid aw-cond-grid" });
    const def = this.host.conditionRegistry.get(condition.type);

    const typeDropdown = new DropdownComponent(grid.createDiv({ cls: "aw-cell" }));
    for (const candidate of this.host.conditionRegistry.all()) {
      typeDropdown.addOption(candidate.type, candidate.label);
    }
    if (!def) typeDropdown.addOption(condition.type, "Unknown condition");
    setDropdownTitle(typeDropdown, def?.label ?? "Unknown condition");
    typeDropdown.setValue(condition.type).onChange((v: string) => {
      const newDef = this.host.conditionRegistry.get(v);
      const property = newDef?.properties[0];
      condition.type = v;
      if (property) {
        condition.property = property.key;
        condition.operator = property.defaultOperator;
        condition.value = property.defaultValue;
      }
      this.clearRowError();
      this.renderConditions();
    });

    if (!def) {
      grid.createDiv({ cls: "aw-cell" });
      grid.createDiv({ cls: "aw-cell" });
      grid.createDiv({ cls: "aw-cell" });
      this.addRemoveButton(grid.createDiv({ cls: "aw-cell aw-cell-remove" }), "Remove condition", () =>
        this.removeCondition(condition),
      );
      return;
    }

    const propDef =
      def.properties.find((p) => p.key === condition.property) ?? def.properties[0];
    if (propDef) condition.property = propDef.key;

    const propertyDropdown = new DropdownComponent(grid.createDiv({ cls: "aw-cell" }));
    for (const property of def.properties) {
      propertyDropdown.addOption(property.key, property.label);
    }
    setDropdownTitle(propertyDropdown, propDef?.label ?? condition.property);
    propertyDropdown.setValue(condition.property).onChange((v: string) => {
      const property = def.properties.find((p) => p.key === v);
      condition.property = v;
      if (property) {
        condition.operator = property.defaultOperator;
        condition.value = property.defaultValue;
      }
      this.clearRowError();
      this.renderConditions();
    });

    if (propDef) {
      const operatorDropdown = new DropdownComponent(grid.createDiv({ cls: "aw-cell" }));
      for (const op of propDef.operators) operatorDropdown.addOption(op, operatorLabel(op));
      if (!propDef.operators.includes(condition.operator)) {
        condition.operator = propDef.defaultOperator;
      }
      setDropdownTitle(operatorDropdown, operatorLabel(condition.operator));
      operatorDropdown.setValue(condition.operator).onChange((v: string) => {
        condition.operator = v as Operator;
        setDropdownTitle(operatorDropdown, operatorLabel(condition.operator));
      });
      this.renderValueInput(grid.createDiv({ cls: "aw-cell" }), propDef, condition);
    } else {
      grid.createDiv({ cls: "aw-cell" });
      grid.createDiv({ cls: "aw-cell" });
    }

    this.addRemoveButton(grid.createDiv({ cls: "aw-cell aw-cell-remove" }), "Remove condition", () =>
      this.removeCondition(condition),
    );
  }

  private renderValueInput(cell: HTMLElement, propDef: ConditionPropertyDef, condition: Condition): void {
    switch (propDef.kind) {
      case "boolean": {
        const dropdown = new DropdownComponent(cell);
        dropdown.addOption("true", "True").addOption("false", "False");
        const label = condition.value === true ? "True" : "False";
        setDropdownTitle(dropdown, label);
        dropdown.setValue(String(condition.value === true)).onChange((v) => {
          condition.value = v === "true";
          setDropdownTitle(dropdown, v === "true" ? "True" : "False");
        });
        break;
      }
      case "enum": {
        const dropdown = new DropdownComponent(cell);
        for (const option of propDef.options ?? []) dropdown.addOption(option.value, option.label);
        const selected = propDef.options?.find((o) => o.value === String(condition.value));
        setDropdownTitle(dropdown, selected?.label ?? String(condition.value));
        dropdown.setValue(String(condition.value)).onChange((v) => {
          condition.value = v;
          const option = propDef.options?.find((o) => o.value === v);
          setDropdownTitle(dropdown, option?.label ?? v);
        });
        break;
      }
      case "number": {
        const input = new TextComponent(cell);
        input.inputEl.type = "number";
        input.inputEl.addClass("aw-number-input");
        input.inputEl.setAttribute("title", String(condition.value));
        input.setValue(String(condition.value)).onChange((v) => {
          const n = Number(v);
          if (v.trim() !== "" && Number.isFinite(n)) condition.value = n;
          input.inputEl.setAttribute("title", v);
        });
        break;
      }
      default: {
        const input = new TextComponent(cell);
        input.inputEl.setAttribute("title", String(condition.value));
        input.setValue(String(condition.value)).onChange((v) => {
          condition.value = v;
          input.inputEl.setAttribute("title", v);
        });
      }
    }
  }

  private removeCondition(condition: Condition): void {
    this.draft.conditions = this.draft.conditions.filter((c) => c !== condition);
    this.clearRowError();
    this.renderConditions();
  }

  /* ---------------- actions ---------------- */

  private renderActions(): void {
    this.actionsEl.empty();
    this.draft.actions.forEach((action, index) => {
      const row = this.actionsEl.createDiv({ cls: "aw-row" });
      const error = this.validation?.actionErrors[index] ?? null;
      if (error) {
        row.addClass("aw-row-invalid");
        row.setAttribute("aria-invalid", "true");
      }
      this.renderActionRow(row, action);
      if (error) createInlineError(row, error);
    });
  }

  private renderActionRow(row: HTMLElement, action: Action): void {
    row.empty();
    const grid = row.createDiv({ cls: "aw-editor-grid aw-action-grid" });

    const actionDropdown = new DropdownComponent(grid.createDiv({ cls: "aw-cell" }));
    for (const candidate of this.host.actionRegistry.all()) {
      actionDropdown.addOption(candidate.type, candidate.label);
    }
    const def = this.host.actionRegistry.get(action.type);
    if (!def) actionDropdown.addOption(action.type, "Unknown action");
    setDropdownTitle(actionDropdown, def?.label ?? "Unknown action");
    actionDropdown.setValue(action.type).onChange((v: string) => {
      action.type = v;
      action.target = "";
      this.clearRowError();
      this.renderActions();
    });

    if (!def) {
      grid.createDiv({ cls: "aw-cell" });
      this.addRemoveButton(grid.createDiv({ cls: "aw-cell aw-cell-remove" }), "Remove action", () =>
        this.removeAction(action),
      );
      return;
    }

    const targetCell = grid.createDiv({ cls: "aw-cell" });
    if (def.targetKind === "plugin") {
      const label = action.target ? `Plugin: ${action.target}` : "Choose plugin…";
      const button = targetCell.createEl("button", {
        cls: "aw-target-button",
        attr: { type: "button", title: label, "aria-label": label },
      });
      button.createSpan({ text: label, cls: "aw-target-button-label" });
      button.addEventListener("click", () => {
        const picker = new PluginSuggestModal(
          this.app,
          this.host.listPlugins(),
          (item) => {
            action.target = item.id;
            this.clearRowError();
            this.renderActions();
          },
          () => this.modalEl.removeClass("aw-modal-covered"),
        );
        this.modalEl.addClass("aw-modal-covered");
        picker.open();
      });
    } else if (def.targetKind === "command") {
      const label = action.target ? `Command: ${action.target}` : "Choose command…";
      const button = targetCell.createEl("button", {
        cls: "aw-target-button",
        attr: { type: "button", title: label, "aria-label": label },
      });
      button.createSpan({ text: label, cls: "aw-target-button-label" });
      button.addEventListener("click", () => {
        const pluginNames = new Map(this.host.listPlugins().map((plugin) => [plugin.id, plugin.name]));
        const picker = new CommandSuggestModal(
          this.app,
          this.host.listCommands(),
          (item) => {
            action.target = item.id;
            this.clearRowError();
            this.renderActions();
          },
          pluginNames,
          () => this.modalEl.removeClass("aw-modal-covered"),
        );
        this.modalEl.addClass("aw-modal-covered");
        picker.open();
      });

      const triggerRow = row.createDiv({ cls: "aw-trigger-row" });
      triggerRow.createSpan({ text: "Trigger", cls: "aw-trigger-label" });
      const triggerDropdown = new DropdownComponent(triggerRow);
      triggerDropdown
        .addOption("onEnter", "Run once when rule activates")
        .addOption("onEvaluate", "Run on every matching evaluation");
      const triggerValue = action.trigger === "onEvaluate" ? "onEvaluate" : "onEnter";
      setDropdownTitle(
        triggerDropdown,
        triggerValue === "onEvaluate"
          ? "Run on every matching evaluation"
          : "Run once when rule activates",
      );
      triggerDropdown.setValue(triggerValue).onChange((v: string) => {
        action.trigger = v as ActionTrigger;
        setDropdownTitle(
          triggerDropdown,
          v === "onEvaluate" ? "Run on every matching evaluation" : "Run once when rule activates",
        );
        renderToggleHint();
      });

      const hintHost = row.createDiv({ cls: "aw-toggle-hint" });
      const renderToggleHint = (): void => {
        hintHost.empty();
        if (!action.target) return;
        const command = this.host.listCommands().find((c) => c.id === action.target);
        if (!command || !isLikelyToggleCommand(command.id, command.name)) return;
        if (action.trigger === "onEvaluate") {
          createCallout(hintHost, {
            tone: "warning",
            icon: "alert-triangle",
            body:
              "This toggle command runs on every matching evaluation — prefer " +
              "“Run once when rule activates” to avoid flapping.",
          });
        } else {
          createCallout(hintHost, {
            tone: "info",
            icon: "info",
            body: "This is a toggle command — it runs once when the rule activates.",
          });
        }
      };
      renderToggleHint();
    } else {
      targetCell.createSpan({ text: "No target needed", cls: "aw-muted-text" });
    }

    this.addRemoveButton(grid.createDiv({ cls: "aw-cell aw-cell-remove" }), "Remove action", () =>
      this.removeAction(action),
    );
  }

  private removeAction(action: Action): void {
    this.draft.actions = this.draft.actions.filter((a) => a !== action);
    this.clearRowError();
    this.renderActions();
  }

  /* ---------------- test preview ---------------- */

  private runTest(): void {
    this.testResultEl.empty();
    const result = this.host.testRule(this.draft);
    if (!result.evaluated) {
      createCallout(this.testResultEl, {
        tone: "info",
        icon: "info",
        body: "No environment snapshot yet — click “Evaluate now” in Diagnostics, then test again.",
      });
      return;
    }

    const tone = result.conditionsMatched ? "success" : "info";
    const title = result.conditionsMatched
      ? "Matches the current environment"
      : "Does not match the current environment";
    const callout = createCallout(this.testResultEl, {
      tone,
      icon: result.conditionsMatched ? "check" : "x",
      title,
    });
    if (result.conditionsMatched && !this.draft.enabled) {
      callout.createDiv({
        cls: "aw-callout-body",
        text: "The rule is disabled, so it would not run.",
      });
    }
    for (const condition of result.conditions) {
      const line = callout.createDiv({
        cls:
          `aw-test-condition aw-tone-${condition.met ? "success" : "muted"}` +
          `${condition.met ? "" : " aw-test-condition-failed"}`,
      });
      createIcon(line, condition.met ? "check" : "x", "aw-test-condition-icon");
      line.createSpan({ text: `${condition.description} — currently ${condition.actual}` });
    }
    if (result.conditionsMatched) {
      const descriptions = this.draft.actions
        .map((action) => this.host.actionRegistry.get(action.type)?.describe(action) ?? "")
        .filter((text) => text.length > 0);
      if (descriptions.length > 0) {
        callout.createDiv({
          cls: "aw-callout-body",
          text: `Would: ${descriptions.join("; ")}`,
        });
      }
    }
  }

  /* ---------------- helpers ---------------- */

  private addRemoveButton(cell: HTMLElement, label: string, onClick: () => void): void {
    const button = new ExtraButtonComponent(cell)
      .setIcon("minus")
      .setTooltip(label)
      .onClick(onClick);
    button.extraSettingsEl.setAttribute("aria-label", label);
  }

  private clearRowError(): void {
    this.validation = null;
    this.errorEl.empty();
  }

  private validate(): boolean {
    const result = validateRuleDraft(
      this.draft,
      this.host.conditionRegistry,
      this.host.actionRegistry,
    );
    this.validation = result;

    if (this.nameSetting) {
      setFieldError(this.nameSetting, result.nameError);
      if (result.nameError) this.nameSetting.settingEl.addClass("aw-tone-error");
      else this.nameSetting.settingEl.removeClass("aw-tone-error");
    }
    this.nameInput?.setAttribute("aria-invalid", result.nameError ? "true" : "false");
    this.renderConditions();
    this.renderActions();

    this.errorEl.empty();
    if (result.globalErrors.length > 0) {
      createCallout(this.errorEl, {
        tone: "error",
        icon: "alert-circle",
        title: "Fix the following before saving",
        lines: result.globalErrors,
      });
    }

    if (!result.valid) {
      if (result.nameError) {
        this.nameInput?.focus();
      } else {
        const invalid = this.contentEl.querySelector<HTMLElement>(".aw-row-invalid");
        if (invalid && typeof invalid.scrollIntoView === "function") {
          invalid.scrollIntoView({ block: "nearest" });
        }
      }
      if (result.globalErrors.length > 0 && typeof this.errorEl.scrollIntoView === "function") {
        this.errorEl.scrollIntoView({ block: "nearest" });
      }
      return false;
    }
    return true;
  }
}

function defaultCondition(type: string, prop: ConditionPropertyDef): Condition {
  return {
    type,
    property: prop.key,
    operator: prop.defaultOperator,
    value: prop.defaultValue,
  };
}
