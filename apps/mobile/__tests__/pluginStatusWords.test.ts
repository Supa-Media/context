/**
 * Settings (Plugins and every other panel) says a state in status words, never a pill (UI/UX guide, sections 2 and 7: "no status
 * pills, anywhere"). The status data still names the old Pill tones, so `statusToneOf` reads them as words.
 */
import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { statusToneOf } from "../features/design/components/StatusWords";

const PANELS = ["PluginsPanel.tsx", "PluginGrantCard.tsx", "PluginRuntimeCard.tsx", "ContextPluginsCard.tsx", "PluginBrowse.tsx"];

describe("plugin statuses are words", () => {
  test.each(PANELS)("%s draws no Pill and no Dot", (file: string) => {
    const source = readFileSync(join(__dirname, "..", "features", "console", "settings", "panels", file), "utf8");
    expect(source).not.toMatch(/components\/Pill"/);
    expect(source).not.toMatch(/components\/Dot"/);
    expect(source).toContain("<StatusWords");
  });

  test("no Settings panel draws a Pill or a Dot", () => {
    const dir = join(__dirname, "..", "features", "console", "settings", "panels");
    const offenders = readdirSync(dir)
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) => /<(Pill|Dot)\b/.test(readFileSync(join(dir, file), "utf8")));
    expect(offenders).toEqual([]);
  });

  test("old tones read as status words, and blue never means a status", () => {
    expect(statusToneOf("ok")).toBe("ok");
    expect(statusToneOf("warn")).toBe("waiting");
    expect(statusToneOf("crit")).toBe("blocked");
    expect(statusToneOf("neutral")).toBe("quiet");
    expect(statusToneOf("accent")).toBe("quiet");
  });
});
