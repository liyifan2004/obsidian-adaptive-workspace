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

  it("Diagnostics 所有宽度都使用标签在上、值在下的堆叠布局（不会出现标签压到值列）", () => {
    const rowRule = rules.find((rule) => rule.selector.trim() === ".aw-diag-row");
    expect(rowRule?.body).toContain("grid-template-columns: minmax(0, 1fr)");
  });

  it("窄窗口（≤680px）给 Diagnostics 留出右侧/底部空白，并允许头部按钮换行", () => {
    expect(css).toMatch(
      /@media \(width <= 680px\)\s*\{[\s\S]*?data-type="adaptive-workspace-diagnostics"[^}]*padding-right:\s*var\(--size-4-16\)/,
    );
    expect(css).toMatch(
      /@media \(width <= 680px\)\s*\{[\s\S]*?data-type="adaptive-workspace-diagnostics"[^}]*padding-bottom:\s*var\(--size-4-12\)/,
    );
    const actionsRule = rules.find((rule) => rule.selector.trim() === ".aw-diag-actions");
    expect(actionsRule?.body).toContain("flex-wrap: wrap");
  });

  it("New rule 文字按钮命中区高度 ≥24px", () => {
    const rule = rules.find((r) => r.selector.trim() === ".aw-new-rule-button");
    const match = rule?.body.match(/min-height:\s*(\d+)px/);
    expect(Number(match?.[1] ?? 0)).toBeGreaterThanOrEqual(24);
  });

  it("Diagnostics 换行用 break-word（普通单词按空格换行，只有长 token 才硬断）", () => {
    const rowRule = rules.find((rule) => rule.selector.trim() === ".aw-diag-value");
    expect(rowRule?.body).toContain("overflow-wrap: break-word");
    expect(rowRule?.body).not.toContain("overflow-wrap: anywhere");
  });
});

describe("contrast guards (WCAG AA)", () => {
  type Rgb = [number, number, number];

  function parseHex(hex: string): Rgb {
    const value = hex.replace("#", "");
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
    ];
  }

  function mix(first: Rgb, second: Rgb, ratio: number): Rgb {
    return [
      first[0] * ratio + second[0] * (1 - ratio),
      first[1] * ratio + second[1] * (1 - ratio),
      first[2] * ratio + second[2] * (1 - ratio),
    ];
  }

  function luminance(rgb: Rgb): number {
    const channel = (value: number): number => {
      const scaled = value / 255;
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  }

  function contrast(first: Rgb, second: Rgb): number {
    const a = luminance(first);
    const b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  function toneToken(scope: string, tone: string): string {
    const match = css.match(
      new RegExp(`\\.${scope} \\.aw-tone-${tone}\\s*\\{[^}]*--aw-tone:\\s*(#[0-9a-fA-F]{6})`),
    );
    expect(match, `${scope} .aw-tone-${tone} 缺少显式 --aw-tone 色值`).not.toBeNull();
    return match?.[1] ?? "#000000";
  }

  function badgeTint(tone: string): number {
    const match = css.match(
      new RegExp(`\\.aw-badge-${tone}\\s*\\{[^}]*color-mix\\(in srgb, var\\(--aw-tone\\) (\\d+)%, transparent\\)`),
    );
    expect(match, `.aw-badge-${tone} 缺少色调混合背景`).not.toBeNull();
    return Number(match?.[1] ?? 0) / 100;
  }

  it("浅色主题的语义色与徽章在 #fff / #f6f6f6 / #f2f2f2 上都达到 4.5:1", () => {
    for (const tone of ["success", "warning", "error"]) {
      const token = parseHex(toneToken("theme-light", tone));
      const tint = badgeTint(tone);
      for (const backgroundHex of ["#ffffff", "#f6f6f6", "#f2f2f2"]) {
        const background = parseHex(backgroundHex);
        expect(
          contrast(token, background),
          `light ${tone} on ${backgroundHex} 低于 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(token, mix(token, background, tint)),
          `light ${tone} badge on ${backgroundHex} 低于 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("浅色命中行内叠加底色后的 Matching now 徽章仍达到 4.5:1", () => {
    const token = parseHex(toneToken("theme-light", "success"));
    const tint = badgeTint("success");
    for (const backgroundHex of ["#ffffff", "#f6f6f6", "#f2f2f2"]) {
      const card = parseHex(backgroundHex);
      const matchedRow = mix(token, card, 0.1);
      const badge = mix(token, matchedRow, tint);
      expect(
        contrast(token, badge),
        `light success badge stacked on matched row over ${backgroundHex} 低于 4.5:1`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("浅色主题的条形/图标色在白底上达到 3:1（非文本对比）", () => {
    for (const tone of ["success", "warning", "error"]) {
      const token = parseHex(toneToken("theme-light", tone));
      expect(contrast(token, parseHex("#ffffff"))).toBeGreaterThanOrEqual(3);
    }
  });

  it("删除确认按钮白字在实心红底上达到 4.5:1", () => {
    const match = css.match(
      /\.aw-delete-confirm\.aw-tone-error\s*\{[^}]*--aw-tone:\s*(#[0-9a-fA-F]{6})/,
    );
    expect(match).not.toBeNull();
    const background = parseHex(match?.[1] ?? "#000000");
    expect(contrast(parseHex("#ffffff"), background)).toBeGreaterThanOrEqual(4.5);
  });

  it("深色主题的错误色与其徽章在 #1c1c1c / #232323 / #282828 上达到 4.5:1", () => {
    const token = parseHex(toneToken("theme-dark", "error"));
    const tint = badgeTint("error");
    for (const backgroundHex of ["#1c1c1c", "#232323", "#282828"]) {
      const background = parseHex(backgroundHex);
      expect(contrast(token, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token, mix(token, background, tint))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
