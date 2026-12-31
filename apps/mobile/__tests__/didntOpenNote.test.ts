/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A note the server was too busy to read (Dev, 2026-12-24): the pane was an
 * empty editor under "What you see is kept; it will catch up." with nothing
 * kept and nothing catching up. Now it is a page of its own, never a notice,
 * and it stays the page while Try again is under way.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("../features/console/files/fileBrowser/retryRead", () => {
  const actual = jest.requireActual("../features/console/files/fileBrowser/retryRead") as typeof import("../features/console/files/fileBrowser/retryRead");
  return {
    ...actual,
    retryUnfinishedRead: (options: Parameters<typeof actual.retryUnfinishedRead>[0]) => actual.retryUnfinishedRead({ ...options, delays: [] }),
  };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
const { ThemeProvider } = require("../features/design/theme") as typeof import("../features/design/theme");
const { DidntOpenNote, didntOpenOnScreen, shortName } =
  require("../features/console/panes/browsePane/DidntOpenNote") as typeof import("../features/console/panes/browsePane/DidntOpenNote");

const NOTE = "projects/harbor-refit.md";
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()?.();
});

function render(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(ThemeProvider, { scheme: "light", children: element })));
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
}
const settle = () =>
  act(async () => {
    for (let n = 0; n < 30; n += 1) await Promise.resolve();
  });

describe("a read the server never got to", () => {
  let browser: FileBrowser;
  let read: () => Promise<unknown>;
  const busy = async () => {
    throw new ConvexError({ code: "STORAGE_UNSAFE", message: "Later." });
  };
  const start = async () => {
    actions["functions/files:listFiles"] = async (args: never) => ({ ...(args as object), folderDefault: "team", truncated: false, manifestUsable: true, entries: [] });
    actions["functions/files:readNote"] = () => read();
    function Probe() {
      browser = useFileBrowser({ workspaceId: "w1", tier: "team", canEdit: true });
      return null;
    }
    render(createElement(Probe));
    await settle();
  };

  test("is this page and no notice, stays it while asked again, and gives way to the note", async () => {
    read = busy;
    await start();
    act(() => void browser.select(NOTE));
    await settle();
    expect(didntOpenOnScreen(browser)).toBe(NOTE);
    expect(browser.notice).toBeNull();
    expect(browser.opening).toBeNull();

    let answer: (note: unknown) => void = () => {};
    read = () => new Promise((resolve) => (answer = resolve));
    act(() => void browser.select(NOTE));
    await settle();
    expect(didntOpenOnScreen(browser)).toBe(NOTE);
    expect(browser.opening).toBe(NOTE);

    answer({ path: NOTE, text: "# Harbor refit\n", etag: "e1", visibility: "team", inherited: "team", exception: false, readOnly: false });
    await settle();
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.didntOpen).toBeNull();
  });

  test("another note, or a refusal on the next try, takes it down", async () => {
    read = busy;
    await start();
    act(() => void browser.select(NOTE));
    await settle();
    read = async () => {
      throw new ConvexError({ code: "NOT_AUTHORIZED", message: "You can't open that." });
    };
    act(() => void browser.select(NOTE));
    await settle();
    expect(browser.didntOpen).toBeNull();
    expect(browser.notice).toBe("You can't open that.");

    read = busy;
    act(() => void browser.select(NOTE));
    await settle();
    read = () => new Promise(() => {});
    act(() => void browser.select("projects/choir-rota.md"));
    await settle();
    expect(browser.didntOpen).toBeNull();
  });
});

describe("the page", () => {
  test("names the note, says it is safe, and Try again asks", () => {
    const onRetry = jest.fn();
    render(createElement(DidntOpenNote, { path: NOTE, trying: false, onRetry }));
    const page = byId("note-didnt-open")!;
    expect(page.getAttribute("role")).toBe("alert");
    expect(page.textContent).toContain("harbor-refit didn’t open");
    expect(page.textContent).toContain("Your note is safe. It took too long to load.");
    act(() => byId("note-didnt-open-retry")!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test("a long name is cut, so the title still says it didn't open", () => {
    const long = shortName(`projects/${"2026_Q4_board_budget_final_version_reviewed_again"}.md`);
    expect(long).toBe("2026_Q4_board_budget_final_version_revi…");
    expect(shortName(NOTE)).toBe("harbor-refit");
    // A name that needs isolating is isolated once, and closed.
    const turned = shortName(`projects/\u202e${"abc".repeat(20)}.md`);
    expect(turned.match(/[\u2066-\u2068]/g) ?? []).toHaveLength((turned.match(/\u2069/g) ?? []).length);
    expect(Array.from(turned.replace(/[\u2066-\u2069]/g, "")).length).toBeLessThanOrEqual(41);
  });

  test("while it is asked again there is only the loading mark", () => {
    render(createElement(DidntOpenNote, { path: NOTE, trying: true, onRetry: () => {} }));
    expect(byId("note-didnt-open-retry")).toBeNull();
    expect(byId("note-didnt-open-trying")).not.toBeNull();
  });
});
