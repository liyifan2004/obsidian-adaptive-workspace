import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sourceRoot = fileURLToPath(new URL("../src", import.meta.url));

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

const files = collectTsFiles(sourceRoot);

describe("图标语言守卫", () => {
  it("源码里不用文本字符充当图标（⚠ ✓ ✕ ≡ ↑ ↓ 🗑）", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (/[⚠✓✕≡↑↓🗑]/u.test(text)) offenders.push(file);
    }
    expect(offenders, `以下文件仍在使用文本字符图标：${offenders.join(", ")}`).toEqual([]);
  });
});
