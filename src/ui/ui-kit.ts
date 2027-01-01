import { setIcon, type Setting } from "obsidian";

/**
 * Shared visual primitives for every Adaptive Workspace surface.
 *
 * One tone vocabulary (success / warning / error / info / muted) drives
 * borders, icon colour, badges and callouts, so warnings and errors read the
 * same in the settings page, the rule editor, the pickers and Diagnostics.
 * Icons always go through `setIcon` with a lucide name — never text glyphs.
 */

export type Tone = "success" | "warning" | "error" | "info" | "muted";

export const TONE_ICON: Record<Tone, string> = {
  success: "check",
  warning: "alert-triangle",
  error: "alert-circle",
  info: "info",
  muted: "circle",
};

/** Create a span holding a lucide icon rendered by Obsidian's `setIcon`. */
export function createIcon(parent: HTMLElement, icon: string, cls?: string): HTMLElement {
  const iconEl = parent.createSpan({ cls: cls ? `aw-icon ${cls}` : "aw-icon" });
  setIcon(iconEl, icon);
  return iconEl;
}

/** Small inline status badge. Colour alone carries the tone. */
export function createBadge(parent: HTMLElement, text: string, tone: Tone = "muted"): HTMLElement {
  return parent.createSpan({ text, cls: `aw-badge aw-badge-${tone} aw-tone-${tone}` });
}

export interface CalloutAction {
  text: string;
  onClick: () => void;
}

export interface CalloutOptions {
  tone?: Tone;
  icon?: string;
  title?: string;
  body?: string;
  lines?: string[];
  action?: CalloutAction;
}

/**
 * Callout block: tone-coloured left bar + lucide icon + normal-weight title.
 * Used for warnings, validation errors and empty notices across all surfaces.
 */
export function createCallout(parent: HTMLElement, options: CalloutOptions): HTMLElement {
  const tone = options.tone ?? "warning";
  const callout = parent.createDiv({ cls: `aw-callout aw-tone-${tone}` });
  if (!options.title && !options.action && options.body) {
    const line = callout.createDiv({ cls: "aw-callout-line" });
    createIcon(line, options.icon ?? TONE_ICON[tone], "aw-callout-icon");
    line.createSpan({ text: options.body });
    for (const extra of options.lines ?? []) {
      callout.createDiv({ cls: "aw-callout-body", text: extra });
    }
    return callout;
  }
  const titleRow = callout.createDiv({ cls: "aw-callout-title" });
  createIcon(titleRow, options.icon ?? TONE_ICON[tone], "aw-callout-icon");
  if (options.title) {
    titleRow.createSpan({ text: options.title, cls: "aw-callout-title-text" });
  }
  if (options.action) {
    const button = titleRow.createEl("button", {
      text: options.action.text,
      cls: "aw-text-button aw-callout-action",
      attr: { type: "button" },
    });
    button.addEventListener("click", () => options.action?.onClick());
  }
  if (options.body) {
    callout.createDiv({ cls: "aw-callout-body", text: options.body });
  }
  for (const line of options.lines ?? []) {
    callout.createDiv({ cls: "aw-callout-body", text: line });
  }
  return callout;
}

/**
 * Field-level validation error on a native `Setting` row. Reuses Obsidian's
 * `setErrorMessage` (which adds `.is-invalid` and the inline error element)
 * and prefixes the message with an error icon in the shared error colour.
 */
export function setFieldError(setting: Setting, message: string | null): void {
  setting.setErrorMessage(message);
  if (message && setting.errorEl) {
    setting.errorEl.empty();
    setting.errorEl.addClass("aw-tone-error");
    createIcon(setting.errorEl, "alert-circle", "aw-inline-error-icon");
    setting.errorEl.createSpan({ text: message });
  }
}

/** Inline error line for custom grid rows (condition / action editor rows). */
export function createInlineError(parent: HTMLElement, message: string): HTMLElement {
  const line = parent.createDiv({ cls: "aw-inline-error aw-tone-error" });
  createIcon(line, "alert-circle", "aw-inline-error-icon");
  line.createSpan({ text: message });
  return line;
}
