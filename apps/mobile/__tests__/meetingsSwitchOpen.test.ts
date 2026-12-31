/**
 * @jest-environment jsdom
 */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { sayMeetingsOff } from "../features/meetings/switchedOff";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";

/**
 * The phone's Meetings page with Meetings off in the workspace the person was last in, and the real reading of which one
 * that is: the list of workspaces often answers before this device does.
 *
 * Sabotage, confirmed: a device still being asked taken for one that knows of no place, and the widget records.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockDevice: KeyValueStore = memoryStore();
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));
const mockRows = {
  workspaces: [
    { workspaceId: "mine", slug: "ada", kind: "personal", role: "owner" },
    { workspaceId: "team", slug: "acme", kind: "shared", role: "member" },
  ],
};
const mockAsk = async () => ({});
jest.mock("convex/react", () => ({ ...jest.requireActual<object>("convex/react"), useQueries: () => mockRows, useAction: () => mockAsk }));
let mockLast: { slug: string } | null | undefined;
jest.mock("../features/console/useLastPlace", () => ({ useLastPlace: () => mockLast }));
const mockShown: string[] = [];
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ quickAction: "meeting" }),
  Redirect: ({ href }: { href: string }) => {
    mockShown.push(href);
    return null;
  },
}));
jest.mock("../features/meetings/MeetingViewsEntry", () => ({
  MeetingsListScreen: () => {
    mockShown.push("the list");
    return null;
  },
}));

test("the widget waits for this device to say which workspace is open", async () => {
  Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.dispatchEvent(new Event("resize"));
  sayMeetingsOff("team", "shared");
  const { default: Route } = jest.requireActual<{ default: () => null }>("../app/(app)/meetings/index");
  const root = createRoot(document.createElement("div"));
  const draw = () => act(async () => {
    root.render(createElement(Route, { key: "page" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  await draw();
  expect(mockShown).toEqual([]);
  mockLast = { slug: "acme" };
  await draw();
  expect(new Set(mockShown)).toEqual(new Set(["/console"]));
  act(() => root.unmount());
});
