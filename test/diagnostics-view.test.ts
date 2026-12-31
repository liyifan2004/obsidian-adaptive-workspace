import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __created, __resetCreated } from "./mocks/obsidian";
import { DiagnosticsView, type DiagnosticsHost, type DiagnosticsSnapshot } from "../src/ui/diagnostics-view";
import type { EvaluateRecord } from "../src/core/state-manager";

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

beforeEach(() => {
  __resetCreated();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DiagnosticsView", () => {
  it("渲染评估记录里的 warnings（数量 + 逐条内容）", async () => {
    const record: EvaluateRecord = {
      time: Date.now(),
      matchedRuleIds: ["r1", "r2"],
      pluginActions: [],
      commandActions: [],
      warnings: [
        'Conflict on plugin "obsidian-git": "Rule B" wants OFF, but "Rule A" (priority 10) wins',
      ],
      errors: [],
    };
    const view = makeView(makeSnapshot({ evaluateLog: [record] }));
    await view.onOpen();

    expect(__created.some((c) => c.text.includes("warnings: 1"))).toBe(true);
    expect(__created.some((c) => c.text.includes('Conflict on plugin "obsidian-git"'))).toBe(true);
    expect(__created.some((c) => c.cls.includes("aw-warn"))).toBe(true);
  });

  it("命中的规则行带 aw-ok 类名", async () => {
    const view = makeView(
      makeSnapshot({
        ruleMatches: [{ ruleId: "r1", ruleName: "Rule A", priority: 10, matched: true }],
      }),
    );
    await view.onOpen();

    expect(__created.some((c) => c.cls.includes("aw-ok"))).toBe(true);
    expect(__created.some((c) => c.text.includes("✓ Matched"))).toBe(true);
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
