import { beforeEach, describe, expect, it } from "vitest";
import {
  Setting,
  __created,
  __icons,
  __resetCreated,
  makeStubElement,
} from "./mocks/obsidian";
import { createBadge, createCallout, createIcon, setFieldError } from "../src/ui/ui-kit";

beforeEach(() => {
  __resetCreated();
  __icons.length = 0;
});

describe("ui-kit", () => {
  it("createIcon 用 setIcon 渲染 lucide 图标而不是文本字符", () => {
    const parent = makeStubElement();
    createIcon(parent, "alert-triangle");
    expect(__icons).toContain("alert-triangle");
  });

  it("createBadge 带上语义色类名", () => {
    const parent = makeStubElement();
    createBadge(parent, "Matching now", "success");
    expect(__created.some((c) => c.text === "Matching now" && c.cls.includes("aw-badge-success"))).toBe(
      true,
    );
  });

  it("createCallout 输出 tone 类名、图标、标题与动作按钮", () => {
    const parent = makeStubElement();
    let clicked = 0;
    createCallout(parent, {
      tone: "warning",
      title: "Unverified display detection",
      body: "Set it manually.",
      action: { text: "Open diagnostics", onClick: () => (clicked += 1) },
    });
    expect(__icons).toContain("alert-triangle");
    expect(__created.some((c) => c.cls.includes("aw-callout") && c.cls.includes("aw-tone-warning"))).toBe(
      true,
    );
    expect(__created.some((c) => c.text === "Open diagnostics" && c.cls.includes("aw-callout-action"))).toBe(
      true,
    );
    expect(__created.some((c) => c.text === "Set it manually.")).toBe(true);
    expect(clicked).toBe(0);
  });

  it("createCallout 默认警告语气", () => {
    createCallout(makeStubElement(), { title: "Careful" });
    expect(__created.some((c) => c.cls.includes("aw-tone-warning"))).toBe(true);
  });

  it("setFieldError 复用原生错误行并加错误图标，传 null 清空", () => {
    const setting = new Setting(makeStubElement());
    setFieldError(setting as never, "Enter a name for this rule.");
    expect(setting.errorEl).not.toBeNull();
    expect(__icons).toContain("alert-circle");
    expect(__created.some((c) => c.text === "Enter a name for this rule.")).toBe(true);

    setFieldError(setting as never, null);
    expect(setting.errorEl).toBeNull();
  });
});
