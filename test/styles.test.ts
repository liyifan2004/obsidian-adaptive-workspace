import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * CSS guards for the two regressions that were invisible in review screenshots:
 *
 * 1. `.aw-rule-matched` lost to Obsidian's card rule
 *    `.setting-group .setting-item:not(.setting-item-heading)` (specificity 0,3,0)
 *    which resets `border` / `padding` — so the green bar and indent never rendered.
 *    Every selector touching `.aw-rule-matched` must out-rank that rule and must
 *    also paint something (box-shadow / background) that a border/padding reset
 *    cannot erase.
 * 2. `!important` and `:has` are forbidden by the project's visual language.
 */

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

interface CssRule {
  selector: string;
  body: string;
}

function parseRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const selector = (match[1] ?? "").trim();
    const body = (match[2] ?? "").trim();
    if (selector && body) rules.push({ selector, body });
  }
  return rules;
}

/** Class/attribute/pseudo-class specificity (0,a,0) for non-nested selectors. */
function classSpecificity(selector: string): number {
  const classes = selector.match(/\.[a-zA-Z0-9_-]+/g) ?? [];
  const attributes = selector.match(/\[[^\]]+\]/g) ?? [];
  const pseudoClasses = selector.match(/:[a-zA-Z-]+/g) ?? [];
  return classes.length + attributes.length + pseudoClasses.length;
}

const rules = parseRules(css);

describe("styles.css guards", () => {
  it("stylelint 禁用的 !important 与 :has 不出现在 styles.css", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toMatch(/:has\(/);
  });

  it(".aw-rule-matched 的每个选择器都压过 Obsidian 设置卡片规则（特异性 ≥ 3）", () => {
    const matchedRules = rules.filter((rule) => rule.selector.includes(".aw-rule-matched"));
    expect(matchedRules.length).toBeGreaterThan(0);
    for (const rule of matchedRules) {
      for (const selector of rule.selector.split(",").map((part) => part.trim())) {
        if (!selector.includes(".aw-rule-matched")) continue;
        expect(
          classSpecificity(selector),
          `选择器 ${selector} 特异性不足，会被 .setting-group .setting-item:not(.setting-item-heading) 覆盖`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it(".aw-rule-matched 除了 border/padding 还画了不会被 shorthand 重置的信号", () => {
    const matchedRules = rules.filter((rule) => rule.selector.includes(".aw-rule-matched"));
    const paintsSignal = matchedRules.some(
      (rule) => rule.body.includes("box-shadow") || rule.body.includes("background-color"),
    );
    expect(paintsSignal).toBe(true);
  });
});
