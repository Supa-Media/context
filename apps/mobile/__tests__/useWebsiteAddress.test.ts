/**
 * @jest-environment jsdom
 *
 * An open website page stays current: when its site's revision moves, or the
 * visitor comes back to the tab, it asks again — and keeps showing the page
 * it has until the new answer arrives, so an edit never blanks the screen.
 * A visitor who is not signed in is answered from the router's copy when it
 * has one; a signed-in one always asks Convex.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import type { ResolvedWebsiteAddress } from "@context/shared";

let mockRevision: string | null | undefined = "1:1";
const mockResolve = jest.fn<(args: unknown) => Promise<ResolvedWebsiteAddress>>();
const mockEdge = jest.fn<(args: unknown) => Promise<ResolvedWebsiteAddress | null>>(async () => null);
let mockSignedIn = false;
let mockOrigin: string | null = null;
/** The revisions the router's next answers were made under; none left is a router that does not say. */
let mockAnsweredUnder: string[] = [];
jest.mock("../features/site/edgeAddress", () => ({
  edgeOrigin: () => mockOrigin,
  fetchEdgeAddress: async (args: unknown) => {
    const address = await mockEdge(args);
    const revision = mockAnsweredUnder.shift();
    return address === null ? null : { address, ...(revision === undefined ? {} : { revision }) };
  },
}));
jest.mock("convex/react", () => ({
  useAction: () => mockResolve,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: mockSignedIn }),
  useQuery: () => mockRevision,
}));
jest.mock("@context/convex/_generated/api", () => ({
  api: { functions: { websites: { resolveAddress: "resolveAddress", siteRevision: "siteRevision" } } },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetSiteAnswers } from "../features/site/siteAnswers";
import { useWebsiteAddress, type WebsiteAddressRequest } from "../features/site/useWebsiteAddress";

const page = (text: string): ResolvedWebsiteAddress => ({
  kind: "page",
  siteName: "Atlas",
  routePath: "/",
  audience: "public",
  title: "Home",
  description: null,
  markdown: text,
  navigation: [],
});

const seen: (ResolvedWebsiteAddress | undefined)[] = [];
function Probe({ request }: { request: WebsiteAddressRequest }) {
  seen.push(useWebsiteAddress(request));
  return null;
}

let root: Root | null = null;
const request = { handle: "atlas", routePath: "/" };
async function mount() {
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root!.render(createElement(Probe, { request })));
}
async function rerender() {
  await act(async () => root!.render(createElement(Probe, { request: { ...request } })));
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  seen.length = 0;
  mockResolve.mockReset();
  mockEdge.mockReset();
  mockEdge.mockImplementation(async () => null);
  mockSignedIn = false;
  mockOrigin = null;
  mockAnsweredUnder = [];
  mockRevision = "1:1";
  // Answers are kept for the tab; each test is a fresh tab.
  resetSiteAnswers();
});

describe("where the answer comes from", () => {
  test("a visitor who is not signed in gets the router's copy, and Convex is not asked", async () => {
    mockEdge.mockResolvedValueOnce(page("Kept"));
    await mount();
    expect(mockEdge).toHaveBeenCalledWith({ handle: "atlas", routePath: "/" });
    expect(mockResolve).not.toHaveBeenCalled();
    expect(seen.at(-1)).toMatchObject({ markdown: "Kept" });
  });

  test("without a copy, Convex answers", async () => {
    mockResolve.mockResolvedValueOnce(page("Asked"));
    await mount();
    expect(mockResolve).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toMatchObject({ markdown: "Asked" });
  });

  test("a signed-in visitor always asks Convex, never the copy", async () => {
    mockSignedIn = true;
    mockEdge.mockResolvedValue(page("Kept"));
    mockResolve.mockResolvedValueOnce(page("Members see this"));
    await mount();
    expect(mockEdge).not.toHaveBeenCalled();
    expect(seen.at(-1)).toMatchObject({ markdown: "Members see this" });
    expect(mockResolve).toHaveBeenCalledWith({ handle: "atlas", routePath: "/" });
  });

  test("on the router's origin, Convex is asked to name the page's pictures rather than carry them", async () => {
    mockSignedIn = true;
    mockOrigin = "https://context.lc";
    mockResolve.mockResolvedValueOnce(page("Members see this"));
    await mount();
    expect(mockResolve).toHaveBeenCalledWith({ handle: "atlas", routePath: "/", pictures: "linked" });
  });

  test("a Convex that refuses the word is asked without it", async () => {
    mockSignedIn = true;
    mockOrigin = "https://context.lc";
    mockResolve.mockRejectedValueOnce(new Error("extra field"));
    mockResolve.mockResolvedValueOnce(page("Members see this"));
    await mount();
    expect(mockResolve).toHaveBeenLastCalledWith({ handle: "atlas", routePath: "/" });
    expect(seen.at(-1)).toMatchObject({ markdown: "Members see this" });
  });
});

// The browser asks for the page before the app runs, so the site may change in between.
describe("an answer older than the site", () => {
  test("is not drawn once the newer revision is known", async () => {
    mockAnsweredUnder = ["1:1", "2:1"];
    mockRevision = "2:1";
    mockEdge.mockResolvedValueOnce(page("Now private")).mockResolvedValueOnce(page("Current"));
    await mount();
    expect(mockEdge).toHaveBeenCalledTimes(2);
    expect(seen).not.toContainEqual(expect.objectContaining({ markdown: "Now private" }));
    expect(seen.at(-1)).toMatchObject({ markdown: "Current" });
  });

  test("is replaced when the first revision Convex reports is a newer one", async () => {
    mockAnsweredUnder = ["1:1", "2:1"];
    mockRevision = undefined;
    mockEdge.mockResolvedValueOnce(page("Now private")).mockResolvedValueOnce(page("Current"));
    await mount();
    mockRevision = "2:1";
    await rerender();
    expect(seen.at(-1)).toMatchObject({ markdown: "Current" });
  });

  test("a current one is asked for once", async () => {
    mockAnsweredUnder = ["1:1"];
    mockEdge.mockResolvedValue(page("Kept"));
    await mount();
    expect(mockEdge).toHaveBeenCalledTimes(1);
  });
});

describe("an open website page", () => {
  test("asks again when the site's revision moves, without blanking in between", async () => {
    mockResolve.mockResolvedValueOnce(page("Old")).mockResolvedValueOnce(page("New"));
    await mount();
    expect(seen.at(-1)).toMatchObject({ markdown: "Old" });

    seen.length = 0;
    mockRevision = "2:1";
    await rerender();
    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(seen).not.toContain(undefined);
    expect(seen.at(-1)).toMatchObject({ markdown: "New" });
  });

  test("an unchanged revision asks nothing more", async () => {
    mockResolve.mockResolvedValue(page("Same"));
    await mount();
    await rerender();
    expect(mockResolve).toHaveBeenCalledTimes(1);
  });

  test("coming back to the tab asks again", async () => {
    mockResolve.mockResolvedValueOnce(page("Old")).mockResolvedValueOnce(page("Edited elsewhere"));
    await mount();
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(mockResolve).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toMatchObject({ markdown: "Edited elsewhere" });
  });
});
