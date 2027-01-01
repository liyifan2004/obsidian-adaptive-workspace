import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __created, __icons, __resetCreated } from "./mocks/obsidian";
import {
  DiagnosticsView,
  formatDiagnosticsText,
  type DiagnosticsHost,
  type DiagnosticsSnapshot,
} from "../src/ui/diagnostics-view";
import type { EvaluateRecord } from "../src/core/state-manager";
import type { PluginDesireInfo } from "../src/core/rule-engine";
import { makeState } from "./helpers";

function makeSnapshot(overrides: Partial<DiagnosticsSnapshot> = {}): DiagnosticsSnapshot {
  return {
    tier: "full",
    probe: {
      remote: true,
      screen: true,
      browserWindow: true,
      plugins: true,
      commands: true,
      via: "window.electron.remote",
      notes: [],
    },
    state: null,
    ruleMatches: [],
    pluginDesires: new Map(),
    ledger: [],
    evaluateLog: [],
    log: [],
    ...overrides,
  };
}

function makeView(snapshot: DiagnosticsSnapshot): DiagnosticsView {
  const host: DiagnosticsHost = {
    getSnapshot: () => snapshot,
    runEvaluateNow: () => undefined,
  };
  return new DiagnosticsView({} as never, host);
}

function makeRecord(overrides: Partial<EvaluateRecord> = {}): EvaluateRecord {
  return {
    time: Date.now(),
    matchedRuleIds: ["r1"],
    pluginActions: [],
    commandActions: [],
    warnings: [],
    errors: [],
    ...overrides,
  };
}

function conflictDesire(): Map<string, PluginDesireInfo> {
  const desire: PluginDesireInfo = {
    pluginId: "obsidian-git",
    enabled: true,
    ruleId: "r1",
    ruleName: "External display: focus mode",
    priority: 30,
    overridden: [
      { ruleId: "r2", ruleName: "Laptop: quiet workspace", enabled: false, priority: 10 },
    ],
  };
  return new Map([[desire.pluginId, desire]]);
}

beforeEach(() => {
  __resetCreated();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DiagnosticsView", () => {
  it("冲突只在 Rules 节用一句人话渲染一次，Evaluate log 只留计数与指向", async () => {
    const record = makeRecord({
      warnings: [
        'Conflict on plugin "obsidian-git": "Laptop: quiet workspace" wants OFF, but "External display: focus mode" (priority 30) wins',
      ],
    });
    const view = makeView(
      makeSnapshot({
        evaluateLog: [record],
        pluginDesires: conflictDesire(),
        ruleMatches: [
          { ruleId: "r1", ruleName: "External display: focus mode", priority: 30, enabled: true, matched: true },
          { ruleId: "r2", ruleName: "Laptop: quiet workspace", priority: 10, enabled: true, matched: true },
        ],
      }),
    );
    await view.onOpen();

    const conflictRows = __created.filter((c) =>
      c.text.includes('"Laptop: quiet workspace" wants obsidian-git off'),
    );
    expect(conflictRows).toHaveLength(1);
    expect(__created.some((c) => c.text.includes("1 warning"))).toBe(true);
    expect(__created.some((c) => c.text.includes("Conflict on plugin"))).toBe(false);
    expect(__created.some((c) => c.cls.includes("aw-tone-warning"))).toBe(true);
    expect(__icons).toContain("alert-triangle");
  });

  it("非冲突警告仍然逐条显示（不被吞掉）", async () => {
    const record = makeRecord({
      warnings: ['Rule "Rule A": unknown action type "legacy" skipped'],
    });
    const view = makeView(makeSnapshot({ evaluateLog: [record] }));
    await view.onOpen();

    expect(__created.some((c) => c.text.includes('unknown action type "legacy"'))).toBe(true);
  });

  it("命中 / 未命中 / 未启用三态用图标区分，不再用文本字符", async () => {
    const view = makeView(
      makeSnapshot({
        ruleMatches: [
          { ruleId: "r1", ruleName: "Rule A", priority: 10, enabled: true, matched: true },
          { ruleId: "r2", ruleName: "Rule B", priority: 10, enabled: true, matched: false },
          { ruleId: "r3", ruleName: "Rule C", priority: 10, enabled: false, matched: false },
        ],
      }),
    );
    await view.onOpen();

    expect(__created.some((c) => c.text === "Matching")).toBe(true);
    expect(__created.some((c) => c.text === "Not matching")).toBe(true);
    expect(__created.some((c) => c.text === "Not enabled")).toBe(true);
    expect(__created.some((c) => c.text === "Not enabled")).toBe(true);
    expect(__icons).toEqual(expect.arrayContaining(["check", "circle-minus", "circle-slash"]));
    expect(__created.some((c) => /[✓✕⚠]/.test(c.text))).toBe(false);
  });

  it("顶部有状态摘要，机器参数折叠进 details 并使用人话标签", async () => {
    const view = makeView(
      makeSnapshot({
        tier: "limited",
        state: makeState(),
      }),
    );
    await view.onOpen();

    expect(__created.some((c) => c.cls === "aw-diag-title" && c.text.includes("Adaptive workspace"))).toBe(
      true,
    );
    expect(__created.some((c) => c.cls === "aw-diag-heading" && c.text === "Summary")).toBe(true);
    expect(__created.some((c) => c.tag === "details" && c.cls.includes("aw-diag-details"))).toBe(true);
    expect(__created.some((c) => c.tag === "summary" && c.text.includes("Machine details"))).toBe(true);
    expect(__created.some((c) => c.text === "Limited — some actions are unavailable")).toBe(true);
    expect(__created.some((c) => c.text === "Set manually")).toBe(true);
    expect(__created.some((c) => c.text === "Normal (windowed)")).toBe(true);
    expect(__created.some((c) => c.text.includes("heuristic-primary"))).toBe(false);
  });

  it("插件日志按同样内容聚合，级别用徽章而不是 warn: 前缀", async () => {
    const now = Date.now();
    const view = makeView(
      makeSnapshot({
        log: [
          { time: now - 2000, level: "warn", message: 'Target plugin "x" is not installed' },
          { time: now - 1000, level: "warn", message: 'Target plugin "x" is not installed' },
          { time: now, level: "warn", message: 'Target plugin "x" is not installed' },
          { time: now, level: "info", message: "Adaptive Workspace started" },
        ],
      }),
    );
    await view.onOpen();

    const rows = __created.filter((c) => c.text.includes('Target plugin "x" is not installed'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain("×3 since");
    expect(__created.some((c) => c.text === "Warning" && c.cls.includes("aw-badge-warning"))).toBe(true);
    expect(__created.some((c) => c.text === "Info" && c.cls.includes("aw-badge-muted"))).toBe(true);
    expect(__created.some((c) => c.text.startsWith("warn:"))).toBe(false);
  });

  it("长日志显示条数与展开入口", async () => {
    const records = Array.from({ length: 12 }, (_, index) =>
      makeRecord({ time: Date.now() - index * 1000 }),
    );
    const view = makeView(makeSnapshot({ evaluateLog: records }));
    await view.onOpen();

    expect(__created.some((c) => c.text === "Evaluate log · 8 of 12")).toBe(true);
    expect(__created.some((c) => c.text === "Show all" && c.cls.includes("aw-text-button"))).toBe(true);
  });

  it("formatDiagnosticsText 保留可报 bug 的原始细节", () => {
    const text = formatDiagnosticsText(
      makeSnapshot({
        state: makeState(),
        ruleMatches: [
          { ruleId: "r1", ruleName: "Rule A", priority: 10, enabled: true, matched: true },
          { ruleId: "r2", ruleName: "Rule B", priority: 10, enabled: false, matched: false },
        ],
        pluginDesires: conflictDesire(),
        log: [{ time: 0, level: "info", message: "Environment access ready — full capability" }],
      }),
    );
    expect(text).toContain("Rule A [matching]");
    expect(text).toContain("Rule B [not enabled]");
    expect(text).toContain('"Laptop: quiet workspace" wants obsidian-git off');
    expect(text).toContain("Environment access ready — full capability");
    expect(text).toContain("window.electron.remote");
  });

  it("重绘后恢复滚动位置", async () => {
    const view = makeView(makeSnapshot());
    await view.onOpen();
    view.contentEl.scrollTop = 120;
    view.render();
    expect(view.contentEl.scrollTop).toBe(120);
  });

  it("连续 requestRender 合并成一次延迟重绘", async () => {
    vi.useFakeTimers();
    const view = makeView(makeSnapshot());
    const renderSpy = vi.spyOn(view, "render");

    view.requestRender();
    view.requestRender();
    view.requestRender();
    expect(renderSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(150);
    expect(renderSpy).toHaveBeenCalledTimes(1);
  });

  it("面板不可见时 requestRender 只做标记，不重绘", async () => {
    vi.useFakeTimers();
    const view = makeView(makeSnapshot());
    const renderSpy = vi.spyOn(view, "render");
    (view.contentEl as unknown as { isShown: () => boolean }).isShown = () => false;

    view.requestRender();
    vi.advanceTimersByTime(500);
    expect(renderSpy).not.toHaveBeenCalled();

    (view.contentEl as unknown as { isShown: () => boolean }).isShown = () => true;
    view.requestRender();
    vi.advanceTimersByTime(150);
    expect(renderSpy).toHaveBeenCalledTimes(1);
  });
});
