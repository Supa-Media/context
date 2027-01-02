/**
 * @jest-environment jsdom
 */

/**
 * The share page, from who is reading to what it shows (`features/share/ShareScreen.tsx`, `openLink.ts`).
 *
 * SABOTAGE: ask before the list of workspaces has loaded, and "waits" fails; treat an unread list as an empty one, and
 * "could not be read" fails; sign in with a workspace that isn't theirs, and "only the workspace everybody" fails; drop the place redirect, and "the team's link" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockGone: string[] = [];
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  Redirect: ({ href }: { href: string }) => { mockGone.push(href); return null; },
  Link: () => null,
}));
jest.mock("@context/convex/_generated/api", () => {
  const anyRef: unknown = new Proxy({}, { get: () => anyRef });
  return { api: anyRef, internal: anyRef };
});
let mockAuth = { isLoading: false, isAuthenticated: true };
let mockMine: unknown;
jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useConvexAuth: () => mockAuth,
  useQuery: () => undefined,
  useQueries: () => ({ mine: mockMine }),
  useMutation: () => async () => null,
  useAction: () => async () => null,
}));
let mockMint: () => Promise<{ accessToken: string }> = async () => ({ accessToken: "held" });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => () => mockMint() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, type FC } from "react";
import { createRoot } from "react-dom/client";
import { ShareScreen, type SiteContext } from "../features/share/ShareScreen";

const TOKEN = `cst1.ws1.${"a".repeat(43)}`;
const MINE = [{ workspaceId: "w1", kind: "personal", role: "owner" }];
const real = globalThis.fetch;
let sent: { body: unknown; as: string | undefined }[] = [];
let view: unknown = null;
const ends: (() => void)[] = [];

beforeEach(() => {
  sent = [];
  view = null;
  mockGone.length = 0;
  mockParams = { token: TOKEN };
  mockAuth = { isLoading: false, isAuthenticated: true };
  mockMine = MINE;
  mockMint = async () => ({ accessToken: "held" });
  globalThis.fetch = (async (_url: string, init: { body: string; headers: Record<string, string> }) => {
    sent.push({ body: JSON.parse(init.body), as: init.headers.Authorization });
    return { ok: true, status: 200, json: async () => ({ view }) };
  }) as never;
});
afterEach(() => {
  while (ends.length > 0) ends.pop()!();
  globalThis.fetch = real;
});

async function open(props: { shortLink?: { handle: string; slug: string }; site?: SiteContext } = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  ends.push(() => { act(() => root.unmount()); container.remove(); });
  const draw = async () => await act(async () => { root.render(createElement(ShareScreen as FC<typeof props>, props)); });
  await draw();
  const shown = (id: string) => container.querySelector(`[data-testid="${id}"]`) !== null;
  return { draw, shown, container };
}

describe("who is reading", () => {
  test("waits for the sign-in and the workspaces, then asks once, as them", async () => {
    mockAuth = { isLoading: true, isAuthenticated: false };
    const page = await open();
    mockAuth = { isLoading: false, isAuthenticated: true };
    mockMine = undefined;
    await page.draw();
    expect(sent).toEqual([]);
    mockMine = MINE;
    await page.draw();
    expect(sent.map(({ as }) => as)).toEqual(["Bearer held"]);
  });

  test.each([
    ["nothing", []],
    ["only the workspace everybody is shown", [{ workspaceId: "w9", kind: "shared", role: "member", pinned: true }]],
  ])("somebody with no workspace of their own, %s, sets one up and comes back to the link", async (_who, mine) => {
    mockMine = mine;
    await open();
    expect(sent.map(({ as }) => as)).toEqual([undefined]);
    expect(mockGone.at(-1)).toBe(`/welcome?next=${encodeURIComponent(`/s/${TOKEN}`)}`);
  });

  test("a list that could not be read, or a sign-in that failed, is another try", async () => {
    mockMine = new Error("down");
    expect((await open()).shown("share-unreached")).toBe(true);
    mockMine = MINE;
    mockMint = async () => { throw new Error("RATE_LIMITED"); };
    expect((await open()).shown("share-unreached")).toBe(true);
    expect(mockGone).toEqual([]);
  });

  test("another try keeps the page, its button and where the keyboard was, and then opens the note", async () => {
    mockMint = async () => { throw new Error("down"); };
    const { container, shown } = await open();
    const button = container.querySelector<HTMLElement>('[data-testid="share-unreached"] [role="button"], [data-testid="share-unreached"] button')!;
    await act(async () => button.focus());
    let fail!: () => void;
    mockMint = () => new Promise((_done, no) => { fail = () => no(new Error("down")); });
    await act(async () => button.click());
    expect(container.textContent).toContain("Trying again…");
    expect(document.activeElement).toBe(button);
    await act(async () => fail());
    expect(container.textContent).toContain("The link may still work.");
    expect(document.activeElement).toBe(button);
    mockMint = async () => ({ accessToken: "held" });
    await act(async () => button.click());
    expect(shown("share-unreached")).toBe(false);
  });

  test("nobody signed in goes to sign in, and back", async () => {
    mockAuth = { isLoading: false, isAuthenticated: false };
    await open();
    expect(mockGone.at(-1)).toBe(`/login?next=${encodeURIComponent(`/s/${TOKEN}`)}`);
  });
});

describe("what it opened", () => {
  test("the team's link goes to the note where they already read it", async () => {
    view = { opens: "place", kind: "note", path: "team/plan.md", workspace: "atlas" };
    await open();
    expect(mockGone.at(-1)).toMatch(/atlas.*plan/);
  });

  test("a link on a customer's domain is asked for by where the site serves it", async () => {
    mockAuth = { isLoading: false, isAuthenticated: false };
    const site: SiteContext = { path: null, entry: "/", navigate: () => {}, signIn: () => {} };
    const page = await open({ shortLink: { handle: "nora", slug: "intake" }, site });
    expect(sent[0]!.body).toEqual({ handle: "nora", slug: "intake", routePath: "/" });
    expect(page.shown("share-site-sign-in")).toBe(true);
    expect(mockGone).toEqual([]);
  });
});
