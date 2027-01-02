/**
 * @jest-environment jsdom
 */

/**
 * "Sign out everywhere" from Profile keeps the page up (SUPA-438). The server ends the session first and asks every
 * live list again, so the lists that need a signed-in person are refused while `useConvexAuth` still says signed in.
 *
 * Sabotage, each confirmed to fail a case here: read any one of these lists with `useQuery`; drop the
 * `isNotAuthenticated` branch in `useQueryWhileSignedIn`; swallow every error there instead of that one.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, Component, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { appScreens } from "./appScreens";
import { PushKeys } from "../features/console/files/data/PushKeys";
import { BotHookFields } from "../../../packages/bots/screens/page/PanelBotHook";
import { useContextMoves } from "../features/console/files/fileBrowser/useContextMoves";
import { useShares } from "../features/console/files/fileBrowser/useShares";
import { useMeaningSearch } from "../features/console/search/useMeaningSearch";
import { AccountSection } from "../features/console/settings/AccountSections";
import { useAskPhones } from "../features/notifications/alerts/useAskPhones";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What each list answers while signed in. The ones in `GUARDED` refuse once the session has ended. */
const ANSWERS: Record<string, unknown> = {
  "authorizations:listMyMachines": [{ grantId: "m1", name: "Context on Test-Mac", approvedAt: 1, tier: "team" }],
  "blocks:listBlockedPeople": [{ userId: "u2", handle: "grace", name: "Grace", blockedAt: 1 }],
  "names:myUsername": { username: "ada", formerNames: [], changesLeft: 2 },
  "names:checkNameAvailable": { available: true, normalized: "ada2" },
  "signInEmails:myEmails": [{ email: "ada@example.com", mail: true }],
  "emailProof:mySessions": [{ id: "s1", signedInAt: 1, current: true, label: "Chrome on Mac" }],
  "contextMoves:listContextMoves": [],
  "shares:listShares": [],
  "meaningSearch:status": { state: "on", canChange: true },
  "workspaces:listMyWorkspaces": [],
  "botHooks:botHookList": [],
  "sheetSources:list": [],
};
const GUARDED = [
  "authorizations:listMyMachines",
  "blocks:listBlockedPeople",
  "names:myUsername",
  "names:checkNameAvailable",
  "contextMoves:listContextMoves",
  "shares:listShares",
  "meaningSearch:status",
  "workspaces:listMyWorkspaces",
  "botHooks:botHookList",
];
const SESSION_ENDED = new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });

/** A server whose lists can start refusing, with every subscriber told, as a live one does. */
function server() {
  const listeners = new Set<() => void>();
  const asked = new Set<string>();
  let refusals: Record<string, Error> = {};
  return {
    asked,
    refuse: (names: string[], error: Error) => {
      refusals = Object.fromEntries(names.map((name) => [name, error]));
      act(() => listeners.forEach((hear) => hear()));
    },
    client: {
      watchQuery: (ref: never) => {
        const name = getFunctionName(ref).replace(/^functions\//, "");
        asked.add(name);
        return {
          onUpdate: (hear: () => void) => {
            listeners.add(hear);
            return () => listeners.delete(hear);
          },
          localQueryResult: () => {
            if (refusals[name] !== undefined) throw refusals[name];
            return ANSWERS[name];
          },
          localQueryLogs: () => undefined,
          journal: () => undefined,
        };
      },
      query: async () => null,
      mutation: async () => null,
      action: async () => null,
      setAuth: (_token: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
      clearAuth: () => {},
    },
  };
}

/** Where a refusal thrown during render lands: the app's error page. */
class ErrorPage extends Component<{ children?: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error === null ? this.props.children : "This screen stopped working";
  }
}

const SIGNED_IN = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => null };
const useSignedIn = () => SIGNED_IN;
let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  root = null;
  jest.restoreAllMocks();
});
const text = () => host.textContent ?? "";

function draw(client: unknown, child: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const page = createElement(ErrorPage, null, child);
  act(() => root!.render(createElement(ConvexProviderWithAuth as never, { client, useAuth: useSignedIn } as never, page)));
}

const DATA = {
  contexts: [{ id: "ws_1", slug: "ada", kind: "personal", role: "owner" }],
  viewer: { name: "ada" },
  clients: [],
  files: {},
};
const profile = (changeUsername = false) => createElement(AccountSection, { section: "profile", data: DATA as never, changeUsername });

describe("Profile, when the session ends under it", () => {
  test("the Macs list goes and the rest of the page stays", () => {
    const live = server();
    draw(live.client, profile());
    expect(text()).toContain("Context on Test-Mac");
    live.refuse(["authorizations:listMyMachines"], SESSION_ENDED);
    expect(text()).not.toContain("Your Macs");
    expect(text()).toContain("ada@example.com");
    expect(text()).toContain("Grace");
    expect(text()).not.toContain("stopped working");
  });

  test.each(GUARDED.filter((name) => /^(authorizations|blocks|names):/.test(name)))("a refused %s leaves the page up", (name) => {
    const live = server();
    draw(live.client, profile(true));
    if (name === "names:checkNameAvailable") type("ada2");
    expect(live.asked).toContain(name);
    live.refuse([name], SESSION_ENDED);
    expect(text()).toContain("ada@example.com");
    expect(text()).toContain("@ada");
  });

  test("any other failure still reaches the error page", () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const live = server();
    draw(live.client, profile());
    live.refuse(["authorizations:listMyMachines"], new Error("Server Error"));
    expect(text()).toBe("This screen stopped working");
  });
});

function type(value: string) {
  const input = host.querySelector<HTMLInputElement>('[data-testid="username-input"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The console stays mounted behind Settings, so its lists are refused in the same moment. */
const BEHIND: [string, () => unknown][] = [
  [
    "contextMoves:listContextMoves",
    () => useContextMoves({ options: OWNER, workspaceId: "ws_1", listingsRef: { current: {} }, offline: { reachability: "online" }, said: null, toasts: [] } as never),
  ],
  ["shares:listShares", () => useShares({ options: OWNER, workspaceId: "ws_1", slug: "ada", listings: {}, indexedPaths: [], deviceNames: { paths: [], folders: [] } } as never)],
  ["meaningSearch:status", () => useMeaningSearch({ workspaceId: "ws_1" as never })],
  ["workspaces:listMyWorkspaces", () => useAskPhones()],
];
/** Parts of a page that can be open behind Settings. */
const PARTS: [string, () => ReactNode][] = [
  ["botHooks:botHookList", () => createElement(BotHookFields, { workspaceId: "ws_1", bot: "helper", canEdit: true })],
  ["sheetSources:list", () => createElement(PushKeys, { workspaceId: "ws_1", path: "data/sales.csv", now: 1 })],
];
const OWNER = { isOwner: true, canEdit: true, destinations: [] };

describe("the console behind it", () => {
  test.each(BEHIND)("a refused %s leaves it up", (name, useRead) => {
    const live = server();
    const Behind = () => {
      useRead();
      return "the console";
    };
    draw(live.client, createElement(Behind));
    expect(live.asked).toContain(name);
    live.refuse([name], SESSION_ENDED);
    expect(text()).toBe("the console");
  });

  test.each(PARTS)("a refused %s leaves the page it is on up", (name, part) => {
    const live = server();
    draw(live.client, part());
    expect(live.asked).toContain(name);
    live.refuse([name], SESSION_ENDED);
    expect(text()).not.toContain("stopped working");
  });

  test("no console screen reads one of them with useQuery", () => {
    const console = join(__dirname, "../features/console");
    const sources = execFileSync("grep", ["-rhzoE", "useQuery\\(\\s*api\\.functions\\.[a-zA-Z.]+", console, ...appScreens], { encoding: "utf8" });
    const read = [...sources.matchAll(/functions\.(\w+)\.(\w+)/g)].map(([, file, name]) => `${file}:${name}`);
    expect(read.length).toBeGreaterThan(0);
    // The Shopify callback is a page of its own, never behind Settings.
    expect(read.filter((name) => GUARDED.includes(name) && name !== "workspaces:listMyWorkspaces")).toEqual([]);
  });
});
