import { beforeEach, describe, expect, it } from "vitest";
import { __created, __icons, __resetCreated, makeStubElement } from "./mocks/obsidian";
import { CommandSuggestModal, PluginSuggestModal } from "../src/ui/pickers";

const toggleCommands = Array.from({ length: 9 }, (_, index) => ({
  id: `workspace:toggle-${index}`,
  name: `Toggle item ${index}`,
}));

beforeEach(() => {
  __resetCreated();
  __icons.length = 0;
});

describe("PluginSuggestModal 空态", () => {
  it("没有已安装插件时解释原因并给出下一步", () => {
    const modal = new PluginSuggestModal({} as never, [], () => undefined);
    modal.onNoSuggestion();
    expect(modal.emptyStateText).toContain("No other plugins are installed.");
    expect(modal.emptyStateText).toContain("Community plugins");
  });

  it("有插件但搜不到时提示换个搜索词", () => {
    const modal = new PluginSuggestModal(
      {} as never,
      [{ id: "obsidian-git", name: "Git" }],
      () => undefined,
    );
    modal.onNoSuggestion();
    expect(modal.emptyStateText).toBe("No matching plugins. Try a different search.");
  });
});

describe("CommandSuggestModal 告警汇总", () => {
  it("大多数结果是 toggle 命令时只在顶部显示一条汇总，逐条不再重复告警", () => {
    const modal = new CommandSuggestModal({} as never, toggleCommands, () => undefined);
    modal.onOpen();
    const results = modal.getSuggestions("toggle");

    expect(results).toHaveLength(9);
    expect(
      __created.some(
        (c) =>
          c.text ===
            "9 of 9 results are toggle commands — they switch something on or off each time they run.",
      ),
    ).toBe(true);
    expect(__icons).toContain("alert-triangle");

    modal.renderSuggestion(toggleCommands[0]!, makeStubElement());
    expect(
      __created.some((c) => c.text.includes("Toggle command — switches something on or off")),
    ).toBe(false);
  });

  it("只有少数 toggle 结果时在行内用图标 + warning 文案提示", () => {
    const items = [
      ...toggleCommands.slice(0, 1),
      { id: "editor:save", name: "Save file" },
      { id: "app:reload", name: "Reload app" },
      { id: "workspace:new-tab", name: "New tab" },
    ];
    const modal = new CommandSuggestModal({} as never, items, () => undefined);
    modal.onOpen();
    modal.getSuggestions("");
    modal.renderSuggestion(toggleCommands[0]!, makeStubElement());
    expect(__created.some((c) => c.cls.includes("aw-pick-warning"))).toBe(true);
    expect(
      __created.some((c) => c.text === "Toggle command — switches something on or off"),
    ).toBe(true);
    expect(__created.some((c) => c.text.includes("⚠"))).toBe(false);
  });

  it("第二行把命名空间映射成插件名；核心命名空间首字母大写", () => {
    const modal = new CommandSuggestModal(
      {} as never,
      [{ id: "my-plugin:do-thing", name: "Do thing" }],
      () => undefined,
      new Map([["my-plugin", "My Plugin"]]),
    );
    modal.renderSuggestion({ id: "my-plugin:do-thing", name: "Do thing" }, makeStubElement());
    expect(__created.some((c) => c.text === "My Plugin · my-plugin:do-thing")).toBe(true);

    modal.renderSuggestion({ id: "workspace:new-tab", name: "New tab" }, makeStubElement());
    expect(__created.some((c) => c.text === "Workspace · workspace:new-tab")).toBe(true);
  });
});
