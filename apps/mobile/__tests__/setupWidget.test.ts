/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * The setup widget: where the first run carries on after the fork (A-05, W-07)
 * and the "You're set up." that closes it (A-09).
 *
 * The wizard lost six screens to this, so the rows have to be as honest as the
 * screens were: each is done because of a fact — a verified binding, notes in
 * the bucket, a client that has actually called — never because somebody
 * pressed past it.
 */

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider } from "convex/react";
import { getFunctionName } from "convex/server";
import { setupView, showSetupWidget } from "../features/console/setupWidget/rules";
import { SetupWidget, WIDGET_BOTTOM, widgetMaxHeight, type SetupActions } from "../features/console/setupWidget/SetupWidget";
import { SetupDone, doneCardMaxHeight } from "../features/console/setupWidget/SetupDone";
import { SetupWidgetHost } from "../features/console/setupWidget/SetupWidgetHost";
import { setupRetired, setupWidgetRetiredKey } from "../features/console/setupWidget/useSetupWidget";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";
import type { ConsoleData, ConsoleStorage } from "../features/console/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const storage = (over: Partial<ConsoleStorage>): ConsoleStorage =>
  ({ connected: true, status: "connected", provider: "r2", conditionalWrite: true, updatedAt: 1, ...over }) as ConsoleStorage;

const claudeUsed = [
  { clientId: "c1", clientName: "Claude", status: "active", isMine: true, lastUsedAt: 1_700_000_000_000 },
];

describe("each row is done because of a fact", () => {
  test("a name and nothing else is one of four, and storage is what to do now", () => {
    const view = setupView({ slug: "seyi", storage: null, grants: [] });
    expect(view.done).toBe(1);
    expect(view.rows.map((row) => row.state)).toEqual(["done", "current", "todo", "todo"]);
    expect(view.rows[1]!.sub).toBe("Not connected yet");
    expect(view.rows[2]!.sub).toBe("Needs storage first");
  });

  test("“Start fresh” landed: our bucket, five folders — three of four, tools next", () => {
    const view = setupView({
      slug: "seyi",
      storage: storage({ managed: true, scaffoldReason: "created", noteCount: 0 }),
      grants: [],
    });
    expect(view.done).toBe(3);
    expect(view.rows[1]!.sub).toBe("Our bucket · @seyi");
    expect(view.rows[2]!.sub).toMatch(/Five folders/);
    expect(view.rows[3]!.state).toBe("current");
    expect(view.complete).toBe(false);
  });

  test("a client that has called is the fourth, and only then is it complete", () => {
    const view = setupView({
      slug: "seyi",
      storage: storage({ noteCount: 47 }),
      grants: claudeUsed,
    });
    expect(view.complete).toBe(true);
    expect(view.rows[2]!.sub).toBe("47 notes");
    expect(view.rows[3]!.title).toBe("Connect your AI");
    expect(view.rows[3]!.sub).toBe("Claude knows your work");
  });

  test("a grant nobody has used is not a connected tool", () => {
    const view = setupView({
      slug: "seyi",
      storage: storage({ noteCount: 3 }),
      grants: [{ clientId: "c1", clientName: "Claude", status: "active", isMine: true, lastUsedAt: null }],
    });
    expect(view.complete).toBe(false);
    expect(view.rows[3]!.sub).toBe("So it remembers what you tell it");
  });

  test("Tex and the console using their own grants connect no AI, so the card never says one is (Urkel's audit, 2026-12-01)", () => {
    const view = setupView({
      slug: "seyi",
      storage: storage({ noteCount: 6 }),
      grants: [
        { clientId: "context_texts", clientName: "Tex", status: "active", isMine: true, lastUsedAt: 1_700_000_000_000 },
        { clientId: "context_console", clientName: "Context (this app)", status: "active", isMine: true, lastUsedAt: 1_700_000_000_000 },
      ],
    });
    expect(view.complete).toBe(false);
    expect(view.rows[3]!.state).toBe("current");
    expect(view.rows[3]!.sub).toBe("So it remembers what you tell it");
  });

  test("a bucket that failed its check is not storage done, and says so", () => {
    const view = setupView({ slug: "seyi", storage: storage({ status: "error" }), grants: [] });
    expect(view.rows[1]!.state).toBe("current");
    expect(view.rows[1]!.sub).toMatch(/Needs attention/);
  });

  test("a verified but empty bucket is not notes done", () => {
    const view = setupView({
      slug: "seyi",
      storage: storage({ scaffoldReason: "empty", noteCount: 0 }),
      grants: [],
    });
    expect(view.rows[2]!.state).toBe("current");
  });

  test("grants still loading are not zero tools", () => {
    const view = setupView({ slug: "seyi", storage: storage({ noteCount: 1 }), grants: undefined });
    expect(view.rows[3]!.state).toBe("current");
    expect(view.rows[3]!.sub).toBe("Checking…");
  });
});

describe("who sees it", () => {
  const base = { demo: false, compact: false, kind: "personal", role: "owner", retired: false };

  test("the owner of a personal workspace, at a pointer width", () => {
    expect(showSetupWidget(base)).toBe(true);
  });

  test("nobody else, and never before the device has answered", () => {
    expect(showSetupWidget({ ...base, role: "member" })).toBe(false);
    expect(showSetupWidget({ ...base, kind: "shared" })).toBe(false);
    expect(showSetupWidget({ ...base, compact: true })).toBe(false);
    expect(showSetupWidget({ ...base, demo: true })).toBe(false);
    expect(showSetupWidget({ ...base, retired: true })).toBe(false);
    // Unknown is not "not retired": drawing it and then pulling it away is the
    // flash `useContextIntro` refuses too.
    expect(showSetupWidget({ ...base, retired: undefined })).toBe(false);
  });
});

function mount(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => {
    root.render(node);
  });
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return {
    container,
    byId,
    press: async (id: string) => {
      const target = byId(id);
      if (target === null) throw new Error(`nothing to press: ${id}`);
      await act(async () => {
        target.click();
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("the widget", () => {
  const calls: string[] = [];
  const actions: SetupActions = {
    onOpenStorage: () => calls.push("storage"),
    onOpenConnections: () => calls.push("connections"),
    onOpenGuide: (agent) => calls.push(`guide:${agent}`),
    onPutAway: () => calls.push("away"),
  };
  const view = setupView({ slug: "seyi", storage: storage({ managed: true, scaffoldReason: "created" }), grants: [] });

  beforeEach(() => {
    calls.length = 0;
  });

  test("says where you are, and opens storage from its row", async () => {
    const widget = mount(createElement(SetupWidget, { slug: "seyi", view, actions, workspaceId: "ws-test", grants: [] }));
    expect(widget.byId("setup-widget-count")?.textContent).toMatch(/^3 of 4/);
    await widget.press("setup-row-storage");
    expect(calls).toEqual(["storage"]);
    widget.unmount();
  });

  test("Claude and ChatGPT are tiles under the last row, and each opens its guide", async () => {
    const widget = mount(createElement(SetupWidget, { slug: "seyi", view, actions, workspaceId: "ws-test", grants: [] }));
    expect(widget.byId("setup-row-tools")?.textContent).toContain("Connect your AI");
    // No bootstrap row any more: bringing over what the AI knows is the guide's last step.
    expect(widget.byId("setup-tool-bootstrap")).toBeNull();
    await act(async () => {});
    expect(widget.byId("agent-tile-claude")?.textContent).toContain("Set up");
    await widget.press("agent-tile-claude");
    await widget.press("agent-tile-chatgpt");
    expect(calls).toEqual(["guide:claude", "guide:chatgpt"]);
    widget.unmount();
  });

  test("a tool that has called turns the row into a Manage link, and the tile says Connected", async () => {
    const done = setupView({ slug: "seyi", storage: storage({ noteCount: 3 }), grants: claudeUsed });
    const widget = mount(
      createElement(SetupWidget, { slug: "seyi", view: done, actions, workspaceId: "ws-test", grants: claudeUsed }),
    );
    await act(async () => {});
    expect(widget.byId("agent-tile-claude")?.textContent).toContain("Connected");
    expect(widget.byId("agent-tile-chatgpt")?.textContent).toContain("Set up");
    await widget.press("setup-row-tools");
    expect(calls).toEqual(["connections"]);
    widget.unmount();
  });

  test("collapses to its header, and can be put away", async () => {
    const widget = mount(createElement(SetupWidget, { slug: "seyi", view, actions, workspaceId: "ws-test", grants: [] }));
    await widget.press("setup-widget-toggle");
    expect(widget.byId("setup-row-storage")).toBeNull();
    await widget.press("setup-widget-toggle");
    await widget.press("setup-widget-hide");
    expect(calls).toEqual(["away"]);
    widget.unmount();
  });
});

describe("“You're set up.”", () => {
  test("states the exit and where to act on it, and closes", async () => {
    let closed = 0;
    const done = mount(
      createElement(SetupDone, { onClose: () => closed++, onCopyBootstrap: async () => true }),
    );
    expect(done.container.textContent).toContain("You're set up.");
    // No Download button: there is no whole-workspace download to wire it to.
    expect(done.byId("setup-done-exit")?.textContent).toMatch(/downloads as a \.zip from Files/);
    expect(done.container.textContent).not.toMatch(/\bDownload\b/);
    await done.press("setup-done-dismiss");
    expect(closed).toBe(1);
    done.unmount();
  });
});

/*
  Dev2, 2026-10-10: the card "bombards you and you couldn't even close it" —
  on a short window its only way out, Close at the foot, was below the bottom
  edge, and the only way to reach it was zooming the browser out. Every card
  the app puts up on its own has to fit the window and close from its top.
*/
describe("it always fits the window and always closes", () => {
  test("the card is never taller than the window, whatever its height", () => {
    for (const height of [380, 560, 700, 900, 1400]) {
      // The host draws it 60px from the top; it keeps a margin below too.
      expect(60 + doneCardMaxHeight(height)).toBeLessThanOrEqual(height - 16);
      expect(doneCardMaxHeight(height)).toBeGreaterThan(0);
    }
  });

  /*
    Dev2, 2026-10-29: in the console the card's layer sits under the top bar
    and above the status line, so a cap taken from the window still let the
    foot ("Bootstrap what your AI already knows") run past the layer's bottom
    and be cut off. The cap follows the layer it is drawn in.
  */
  test("the card is capped by the layer it is drawn in, not the window", () => {
    const done = mount(
      createElement(SetupDone, { onClose: () => {}, onCopyBootstrap: async () => true, areaHeight: 500 }),
    );
    const card = done.byId("setup-done") as HTMLElement | null;
    expect(card).not.toBeNull();
    expect(getComputedStyle(card!).maxHeight).toBe(`${doneCardMaxHeight(500)}px`);
    done.unmount();
  });

  test("the widget's header stays on screen above a long checklist", () => {
    for (const height of [380, 560, 900]) {
      // Anchored above the `+`, it may not grow past the top edge.
      expect(WIDGET_BOTTOM + widgetMaxHeight(height)).toBeLessThanOrEqual(height - 16);
    }
  });

  test("the widget sits above the + in the corner they share, not on it", () => {
    // The + is 56pt, 24pt from the bottom: the card's last row was under it (2026-11-21).
    expect(WIDGET_BOTTOM).toBeGreaterThanOrEqual(24 + 56 + 8);
  });

  test("a close mark sits in the card's corner, outside the part that scrolls", async () => {
    let closed = 0;
    const done = mount(createElement(SetupDone, { onClose: () => closed++, onCopyBootstrap: async () => true }));
    const dismiss = done.byId("setup-done-dismiss");
    expect(dismiss).not.toBeNull();
    expect(dismiss?.getAttribute("aria-label")).toBe("Close");
    expect(done.byId("setup-done-body")?.contains(dismiss!)).toBe(false);
    await done.press("setup-done-dismiss");
    expect(closed).toBe(1);
    done.unmount();
  });

  test("Escape closes it, unless something is open over it", async () => {
    let closed = 0;
    const done = mount(createElement(SetupDone, { onClose: () => closed++, onCopyBootstrap: async () => true }));
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(closed).toBe(1);
    done.unmount();

    const covered = mount(
      createElement(SetupDone, { onClose: () => closed++, onCopyBootstrap: async () => true, closeOnEscape: false }),
    );
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(closed).toBe(1);
    covered.unmount();
  });
});

describe("put away on the account, not only this device", () => {
  test("either one saying yes is put away; only the device can leave it unknown", () => {
    expect(setupRetired(true, undefined)).toBe(true);
    expect(setupRetired(undefined, true)).toBe(true);
    expect(setupRetired(false, false)).toBe(false);
    expect(setupRetired(false, undefined)).toBeUndefined();
    expect(setupRetired(undefined, false)).toBe(false);
  });
});

describe("mounted over a workspace", () => {
  let mutations: string[] = [];
  function clientAnswering(grants: unknown) {
    return {
      watchQuery: (ref: never) => ({
        localQueryResult: () => (getFunctionName(ref) === "functions/grants:listGrants" ? grants : undefined),
        onUpdate: () => () => {},
        journal: () => undefined,
      }),
      mutation: async (ref: never) => {
        mutations.push(getFunctionName(ref));
        return null;
      },
      action: async () => ({}),
      connectionState: () => ({ isWebSocketConnected: true }),
    } as never;
  }

  function demo(contextId: string): ConsoleData {
    let latest: ConsoleData | null = null;
    function Probe() {
      latest = useDemoConsoleData();
      return null;
    }
    const probe = mount(createElement(Probe));
    act(() => {
      latest!.selectContext(contextId);
    });
    probe.unmount();
    return { ...latest!, demo: false, storage: storage({ managed: true, scaffoldReason: "created" }) } as ConsoleData;
  }

  function setWidth(width: number) {
    Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  beforeEach(() => {
    mutations = [];
    window.localStorage.clear();
    setWidth(1400);
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });

  async function host(data: ConsoleData) {
    const view = mount(
      createElement(ConvexProvider, { client: clientAnswering([]) }, createElement(SetupWidgetHost, { data })),
    );
    await act(async () => {});
    return view;
  }

  test("appears for the owner of their personal workspace, and “Hide” is remembered", async () => {
    const data = demo("seyi");
    const first = await host(data);
    expect(first.byId("setup-widget")).not.toBeNull();
    await first.press("setup-widget-hide");
    expect(first.byId("setup-widget")).toBeNull();
    expect(window.localStorage.getItem(setupWidgetRetiredKey("seyi"))).not.toBeNull();
    expect(mutations).toContain("functions/workspaces:retireSetupWidget");
    first.unmount();

    // The reload: still put away.
    const second = await host(data);
    expect(second.byId("setup-widget")).toBeNull();
    second.unmount();
  });

  /** The same data, with the account's answer on the selected row. */
  function withAccount(data: ConsoleData, retired: boolean): ConsoleData {
    return {
      ...data,
      contexts: data.contexts.map((context) =>
        context.id === data.selectedContextId ? { ...context, setupRetired: retired } : context,
      ),
    };
  }

  test("a full browser store cannot bring it back: the account still hears the press", async () => {
    // What a console that has cached a few hundred notes looks like: every
    // write to `localStorage` throws, and the device flag never lands.
    const quota = jest.spyOn(Storage.prototype, "setItem").mockImplementation((key: string) => {
      if (key === setupWidgetRetiredKey("seyi")) {
        throw new DOMException("full", "QuotaExceededError");
      }
    });
    try {
      const first = await host(withAccount(demo("seyi"), false));
      await first.press("setup-widget-hide");
      expect(first.byId("setup-widget")).toBeNull();
      expect(window.localStorage.getItem(setupWidgetRetiredKey("seyi"))).toBeNull();
      expect(mutations).toEqual(["functions/workspaces:retireSetupWidget"]);
      first.unmount();

      // The refresh: the device remembers nothing, the account does.
      const second = await host(withAccount(demo("seyi"), true));
      expect(second.byId("setup-widget")).toBeNull();
      second.unmount();
    } finally {
      quota.mockRestore();
    }
  });

  test("a device that cannot read its flag never tells the account it was put away", async () => {
    const broken = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      const view = await host(withAccount(demo("seyi"), false));
      expect(mutations).toEqual([]);
      view.unmount();
    } finally {
      broken.mockRestore();
    }
  });

  test("put away on the account stays away on a device that never closed it", async () => {
    const view = await host(withAccount(demo("seyi"), true));
    expect(view.byId("setup-widget")).toBeNull();
    expect(mutations).toEqual([]);
    view.unmount();
  });

  test("a device that put it away before the account knew carries that up", async () => {
    window.localStorage.setItem(setupWidgetRetiredKey("seyi"), "1");
    const view = await host(withAccount(demo("seyi"), false));
    expect(view.byId("setup-widget")).toBeNull();
    expect(mutations).toEqual(["functions/workspaces:retireSetupWidget"]);
    view.unmount();
  });

  test("never over somebody else's workspace", async () => {
    const view = await host(demo("lk"));
    expect(view.byId("setup-widget")).toBeNull();
    view.unmount();
  });

  test("never on a phone, where the workspace's own band carries the offers", async () => {
    setWidth(390);
    const view = await host(demo("seyi"));
    expect(view.byId("setup-widget")).toBeNull();
    view.unmount();
  });
});
