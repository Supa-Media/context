/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { GRANT_LIST_WAIT_MS, TOPIC_WAIT_MS, useObjectAccess } from "../features/access/useObjectAccess";
import type { ObjectAccessOptions } from "../features/access/objectAccess";
import { useMembers } from "../features/console/members/useMembers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockClient = {};
const mockMint = jest.fn();
let mockSession: string | null = "first";
const mockQueries: string[][] = [];
const mockSockets: ObjectAccessOptions[] = [];
const mockSubscribe = jest.fn();
const mockClose = jest.fn();
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => mockSession }));
jest.mock("convex/react", () => ({
  useConvex: () => mockClient,
  useAction: () => mockMint,
  useMutation: () => jest.fn(),
  useQueries: (spec: Record<string, unknown>) => {
    mockQueries.push(Object.keys(spec));
    return { ...(spec.members ? { members: [{ userId: "fallback" }] } : {}), ...(spec.invitations ? { invitations: [] } : {}) };
  },
}));
jest.mock("../features/access/objectAccess", () => ({
  openObjectAccess: (options: ObjectAccessOptions) => {
    mockSockets.push(options);
    return { subscribe: mockSubscribe, close: mockClose };
  },
}));

let root: ReturnType<typeof createRoot>;
const renders: string[][] = [];
let ownerState: [boolean, boolean] | undefined;
function Probe({ id, kind }: { id: string; kind?: string }) {
  const view = useMembers({ workspaceId: id as never, role: "owner", kind });
  ownerState = view.actions ? [!!view.actions.iAmOwner, !!view.actions.coOwnersAllowed] : undefined;
  renders.push([...view.members.map(m => m.userId), ...view.invitations.map(i => i.invitationId)]);
  return null;
}
const render = (id = "alpha") => act(() => root.render(createElement(Probe, { id })));
const deliver = (topic: string, rows: unknown, socket = mockSockets[0]) => act(() => socket.onTopic(topic, rows));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSession = "first";
  mockQueries.length = mockSockets.length = renders.length = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

test.each(["personal", "shared"])("a confirmed single owner needs no ownership query for a %s workspace", (kind) => {
  act(() => root.render(createElement(Probe, { id: "alpha", kind })));
  const me = { userId: "owner", role: "owner", isMe: true };
  deliver("members", [{ ...me, soleOwner: true }]);
  deliver("invites", []);
  expect(mockQueries.every(keys => keys.length === 0)).toBe(true);
  expect(ownerState).toEqual([true, kind === "shared"]);
  // A new co-owner needs the handover-aware answer. A previous sole owner cannot linger.
  deliver("members", [me, { userId: "new", role: "owner", isMe: false }]);
  expect(mockQueries.at(-1)).toEqual(["ownership"]);
  expect(ownerState).toEqual([false, false]);
  deliver("members", [{ userId: "new", role: "owner", soleOwner: true, isMe: false }]);
  expect(mockQueries.at(-1)).toEqual([]);
  expect(ownerState).toEqual([false, kind === "shared"]);
  deliver("members", undefined);
  expect(mockQueries.at(-1)).toEqual(["ownership", "members"]);
});

test("one workspace socket handles both reads without either Convex list subscription, even during startup", () => {
  render();
  expect(mockSockets).toHaveLength(1);
  expect(mockSubscribe).toHaveBeenLastCalledWith(["members", "invites"]);
  deliver("members", [{ userId: "member" }]);
  deliver("invites", [{ invitationId: "invite" }]);
  act(() => jest.advanceTimersByTime(TOPIC_WAIT_MS));
  expect(renders.at(-1)).toEqual(["member", "invite"]);
  for (const spec of mockQueries) expect(spec).toEqual(["ownership"]);
  deliver("members", undefined);
  expect(mockQueries.at(-1)).toEqual(["ownership", "members"]);
  expect(renders.at(-1)).toEqual(["fallback", "invite"]);
});

test("each topic falls back independently on refusal or timeout, and a late answer replaces the fallback", () => {
  render();
  deliver("invites", undefined);
  expect(mockQueries.at(-1)).toEqual(["ownership", "invitations"]);
  act(() => jest.advanceTimersByTime(TOPIC_WAIT_MS));
  expect(mockQueries.at(-1)).toEqual(["ownership", "members", "invitations"]);
  expect(renders.at(-1)).toEqual(["fallback"]);
  deliver("members", []);
  expect(mockQueries.at(-1)).toEqual(["ownership", "invitations"]);
  expect(renders.at(-1)).toEqual([]);
});

test("the first render after a workspace or sign-in change cannot reuse previous rows or a late reply", () => {
  render();
  for (const [id, session] of [["beta", "first"], ["alpha", "first"], ["alpha", "second"]]) {
    const socket = mockSockets[mockSockets.length - 1];
    deliver("members", [{ userId: "private" }], socket);
    deliver("invites", [{ invitationId: "private" }], socket);
    expect(renders.at(-1)).toEqual(["private", "private"]);
    renders.length = 0;
    mockSession = session;
    render(id);
    deliver("members", [{ userId: "late" }], socket);
    for (const rows of renders) expect(rows).toEqual([]);
  }
  expect(mockSockets).toHaveLength(4);
  expect(mockClose).toHaveBeenCalledTimes(3);
  mockSession = null;
  render();
  expect(mockSockets).toHaveLength(4);
  expect(mockQueries.at(-1)).toEqual(["ownership", "members", "invitations"]);
});

test("personal inbox waits only for its first answer and releases the fallback on a late reply", () => {
  const states: string[] = [];
  function Inbox() {
    const topic = useObjectAccess("person", "personal" as never, "shared_to_me");
    states.push(topic.pending ? "waiting" : topic.served ? "object" : "fallback");
    return null;
  }
  act(() => root.render(createElement(Inbox)));
  expect(states.at(-1)).toBe("waiting");
  act(() => jest.advanceTimersByTime(TOPIC_WAIT_MS));
  expect(states.at(-1)).toBe("fallback");
  deliver("shared_to_me", []);
  expect(states.at(-1)).toBe("object");
  deliver("shared_to_me", undefined);
  expect(states.at(-1)).toBe("fallback");
});

// Sabotage: one wait for every topic → fails on the first `pending`; the longer wait left out of a refusal → the last.
test("the AI connections list waits out a slow start before its fallback, and a refusal still ends the wait", () => {
  let seen: ReturnType<typeof useObjectAccess> | undefined;
  function Connections() {
    seen = useObjectAccess("person", "personal" as never, "grant_list");
    return null;
  }
  act(() => root.render(createElement(Connections)));
  act(() => jest.advanceTimersByTime(TOPIC_WAIT_MS * 2));
  expect(seen?.pending).toBe(true);
  act(() => jest.advanceTimersByTime(GRANT_LIST_WAIT_MS));
  expect(seen).toMatchObject({ pending: false, served: false });

  act(() => root.render(null));
  act(() => root.render(createElement(Connections)));
  expect(seen?.pending).toBe(true);
  deliver("grant_list", undefined, mockSockets.at(-1));
  expect(seen).toMatchObject({ pending: false, served: false });
});
