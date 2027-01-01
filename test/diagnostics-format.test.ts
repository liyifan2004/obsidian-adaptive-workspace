import { describe, expect, it } from "vitest";
import {
  aggregateLogEntries,
  capabilityTierLabel,
  detectionMethodLabel,
  formatEvaluationLine,
  formatEvaluationSummary,
  matchMethodLabel,
  windowStateLabel,
} from "../src/ui/diagnostics-format";

describe("diagnostics-format", () => {
  it("评估摘要使用人话单复数", () => {
    expect(
      formatEvaluationSummary({
        matchedRuleIds: ["a", "b"],
        pluginActions: ["x"],
        commandActions: ["y"],
        warnings: ["w"],
        errors: ["e"],
      }),
    ).toBe("2 matched · 2 actions · 1 error · 1 warning");
  });

  it("评估行包含时间与摘要", () => {
    const line = formatEvaluationLine({
      time: new Date(2026, 0, 1, 12, 30, 5).getTime(),
      matchedRuleIds: [],
      pluginActions: [],
      commandActions: [],
      warnings: [],
      errors: [],
    });
    expect(line).toContain("0 matched · 0 actions");
  });

  it("内部标识符都有用户语言映射", () => {
    expect(capabilityTierLabel("full")).toContain("Full");
    expect(capabilityTierLabel("degraded")).toContain("Degraded");
    expect(detectionMethodLabel("heuristic-primary")).toBe("Guessed from the primary display (unverified)");
    expect(detectionMethodLabel("manual")).toBe("Set manually");
    expect(matchMethodLabel("intersection-area")).toBe("Largest overlap with a display");
    expect(windowStateLabel("maximized")).toBe("Maximized");
  });

  it("插件日志相同内容聚合为一条，带次数与时间范围，最新在前", () => {
    const groups = aggregateLogEntries([
      { time: 100, level: "warn", message: "same" },
      { time: 200, level: "info", message: "other" },
      { time: 300, level: "warn", message: "same" },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      level: "warn",
      message: "same",
      count: 2,
      latestTime: 300,
      earliestTime: 100,
    });
    expect(groups[1]?.message).toBe("other");
  });

  it("同文案不同级别或不同详情不聚合", () => {
    const groups = aggregateLogEntries([
      { time: 1, level: "warn", message: "m", detail: "a" },
      { time: 2, level: "error", message: "m", detail: "a" },
      { time: 3, level: "warn", message: "m", detail: "b" },
    ]);
    expect(groups).toHaveLength(3);
  });
});
