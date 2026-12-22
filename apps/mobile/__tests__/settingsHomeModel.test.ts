/**
 * @jest-environment jsdom
 */
import { describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useAction: () => async () => undefined,
  useMutation: () => async () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvex: () => undefined,
  useQuery: () => undefined,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { TEX_SETTINGS } from "@context/shared/src/texContract/texSettings.cjs";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";
import type { ConsoleData } from "../features/console/types";
import { settingsHome, readableLine } from "../features/console/settings/home/homeModel";
import { FIELD_OF } from "../features/console/settings/panels/TexHabits";
import { SETTINGS_SECTIONS } from "../features/console/settings/sections";

/**
 * The one-page settings home (Dev2, 2026-11-12), read as data.
 *
 * SABOTAGE: drop a key from `settingsHome`'s `pick` lists and "every section
 * this context has is a row" fails; write a Tex row by hand instead of from
 * `TEX_SETTINGS` and "one list" fails when the registry changes.
 */
function demoData(): ConsoleData {
  let out: ConsoleData | null = null;
  function Probe() {
    out = useDemoConsoleData();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  if (out === null) throw new Error("the demo console did not resolve");
  return out;
}

const data = demoData();

describe("every setting is on the page", () => {
  test("every section is a row once, but for the ones that belong to another page", () => {
    // General opens the first three; the Tex page opens Messages.
    const onAPage = ["folders", "meetings", "emoji", "messages"];
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, texLine: "+15555550177", canSignOut: true });
    const opened = home
      .flatMap((section) => section.rows)
      .flatMap((row) => (row.action.kind === "open" ? [row.action.key] : []));
    expect([...opened].sort()).toEqual(
      SETTINGS_SECTIONS.map((entry) => entry.key as string).filter((key) => !onAPage.includes(key)).sort(),
    );
  });

  test("a section this context does not have is absent, not greyed", () => {
    const sections = SETTINGS_SECTIONS.filter((entry) => entry.key !== "premium");
    const home = settingsHome({ data, sections, canSignOut: false });
    const ids = home.flatMap((section) => section.rows).map((row) => row.id);
    expect(ids).not.toContain("premium");
    expect(ids).not.toContain("sign-out");
    // No Tex line configured: no row promising one.
    expect(ids).not.toContain("tex-line");
  });

  test("no per-account email address is offered as a way in (Dev, 2026-12-01)", () => {
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, texLine: "+15555550177", canSignOut: true });
    const rows = home.flatMap((section) => section.rows);
    expect(rows.map((row) => row.id)).not.toContain("capture-address");
    expect(JSON.stringify(rows)).not.toContain("@context.lc");
  });

  test("leaving is on the page: the workspace's download is its own row", () => {
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, canSignOut: true });
    const workspace = home.find((section) => section.id === "workspace");
    expect(workspace?.rows.map((row) => row.id)).toContain("download");
  });

  test("everything in the Workspace section is that workspace's, and it comes after everything that follows you", () => {
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, texLine: "+15555550177", canSignOut: true });
    const ids = home.map((section) => section.id);
    expect(ids.indexOf("workspace")).toBeGreaterThan(ids.indexOf("account"));
    expect(ids.indexOf("workspace")).toBeGreaterThan(ids.indexOf("tex"));
    const workspaceKeys = home
      .find((section) => section.id === "workspace")!
      .rows.flatMap((row) => (row.action.kind === "open" ? [row.action.key] : []));
    const scopeOf = new Map(SETTINGS_SECTIONS.map((entry) => [entry.key, entry.scope]));
    for (const key of workspaceKeys) expect(scopeOf.get(key)).toBe("context");
  });

  test("a row's line is its value, never a sentence about the setting", () => {
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, texLine: "+15555550177", canSignOut: true });
    for (const row of home.flatMap((section) => section.rows)) {
      if (row.line === null) continue;
      expect(row.line.split(/\s+/).length).toBeLessThanOrEqual(7);
      expect(row.line).not.toMatch(/\.$/);
    }
  });
});

describe("the settings Tex changes by text have switches in the app", () => {
  test("the panel has a switch for every `setting` row Tex changes by text, and no other", () => {
    const rows = TEX_SETTINGS.filter((setting) => setting.via === "setting").map((setting) => setting.key);
    expect(Object.keys(FIELD_OF).sort()).toEqual([...rows].sort());
  });

  test("the Tex section is one page, and it holds them", () => {
    const home = settingsHome({ data, sections: SETTINGS_SECTIONS, canSignOut: true });
    const tex = home.find((section) => section.id === "tex")!;
    expect(tex.rows.map((row) => row.id)).toEqual(["tex"]);
    expect(tex.rows[0]?.action).toEqual({ kind: "open", key: "tex", label: "Change" });
  });
});

test("a US line reads the way people write it", () => {
  expect(readableLine("+15555550177")).toBe("+1 (555) 555-0177");
  expect(readableLine("+447700900123")).toBe("+447700900123");
});
