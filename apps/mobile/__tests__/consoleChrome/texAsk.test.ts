/**
 * @jest-environment jsdom
 */
/**
 * SIGNING IN ON TEX LANDS ON TEX (Urkel's onboarding audit, 2026-12-01; Steve Jobs' priority #1, 2026-12-02).
 *
 * tex.lc's `/login?next=/text` sends somebody it has no Tex line to show on to the console. That used to be bare
 * `/console`: a blank "Choose a note", no Tex anywhere. Now it is `/console?tex=1`, which carries the ask across the
 * landing's redirect into a workspace, and there opens the right panel on its Tex tab once; a phone has no panel, so
 * it goes to the person's own Tex page.
 *
 * SABOTAGE, applied and reverted:
 *  - `setTexAt` not called in `useConsoleAside`: "?tex=1 opens the panel on the Tex tab" fails: the panel shows
 *    Meetings.
 *  - the phone branch dropped: "on a phone, ?tex=1 goes to the Tex page" fails.
 *  - `withTexAsk` returning the href unchanged: the landing unit test fails.
 */
import { describe, expect, test } from "@jest/globals";
// `./fixtures` first, for the mocks it registers (see `switcherAndNav.test.ts`).
import { mockConsoleState, mountConsole } from "./fixtures";
import { forgetAsideChoice } from "../../features/console/aside/asideChoice";
import { TEX_PANEL_HREF, texFromQuery, withTexAsk } from "../../features/console/aside/texAsk";

const withQuery = (query: Record<string, string>, run: () => void) => {
  mockConsoleState.query = query;
  mockConsoleState.paramsSet.length = 0;
  mockConsoleState.replaced.length = 0;
  // The panel's chosen tab outlives a mount, as it does across a session's consoles.
  forgetAsideChoice();
  try {
    run();
  } finally {
    mockConsoleState.query = {};
    mockConsoleState.paramsSet.length = 0;
    mockConsoleState.replaced.length = 0;
  }
};

/** The panel is showing Tex: its chat is drawn and Meetings, the default tab, is not. */
const showingTex = (app: ReturnType<typeof mountConsole>) => app.find("aside-tex") !== null && app.find("aside-meetings") === null;

describe("the Tex address", () => {
  test("?tex=1 asks for Tex, and the landing carries it across its redirect", () => {
    expect(TEX_PANEL_HREF).toBe("/console?tex=1");
    expect(texFromQuery("1")).toBe(true);
    expect(texFromQuery(["1"])).toBe(true);
    expect(texFromQuery(undefined)).toBe(false);
    expect(texFromQuery("0")).toBe(false);
    expect(withTexAsk("/console/@nora")).toBe("/console/@nora?tex=1");
    expect(withTexAsk("/console/@nora?note=a.md")).toBe("/console/@nora?note=a.md&tex=1");
    expect(withTexAsk("/console/@nora?tex=1")).toBe("/console/@nora?tex=1");
    expect(withTexAsk("/console/@nora#top")).toBe("/console/@nora?tex=1#top");
  });
});

describe("on a layout with a right panel", () => {
  test("?tex=1 opens the panel on the Tex tab once and clears itself", () => {
    withQuery({ tex: "1" }, () => {
      const app = mountConsole(1440);
      expect(app.find("aside-panel")).not.toBeNull();
      expect(showingTex(app)).toBe(true);
      expect(mockConsoleState.paramsSet).toEqual([{ tex: undefined }]);
      expect(mockConsoleState.replaced).toEqual([]);
      app.unmount();
    });
  });

  test("without it the panel does not open on Tex", () => {
    withQuery({}, () => {
      const app = mountConsole(1440);
      expect(showingTex(app)).toBe(false);
      app.unmount();
    });
  });
});

describe("on a phone", () => {
  test("?tex=1 goes to the Tex page, and opens no panel", () => {
    withQuery({ tex: "1" }, () => {
      const app = mountConsole(390);
      expect(app.find("aside-panel")).toBeNull();
      expect(mockConsoleState.replaced).toEqual(["/tex"]);
      app.unmount();
    });
  });
});
