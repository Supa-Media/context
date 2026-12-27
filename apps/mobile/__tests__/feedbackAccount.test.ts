/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * A waiting report and the account it was written in, with the real host,
 * transport and queue: only the session's token, the server and the device's
 * storage are stand-ins.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   the account is not taken back when the host goes                       1
 *   a server that names another account is ignored                         1
 *   the queue is not tried again when the account becomes known            1
 */

let mockToken: string | null = null;
let mockServerUp = true;
/** Run once inside the next send, before the server answers. */
let mockDuringSend: (() => Promise<void>) | null = null;
const mockFiled: string[] = [];
/** The account each send asked the server to check it against. */
const mockCheckedAgainst: unknown[] = [];
const mockConvex = {
  action: async (_name: unknown, args: Record<string, unknown>) => {
    const during = mockDuringSend;
    mockDuringSend = null;
    await during?.();
    if (!mockServerUp) throw new Error("no answer");
    if ("account" in args) throw new Error("the account must stay on the device");
    mockFiled.push(args.clientReportId as string);
    mockCheckedAgainst.push(args.authorAccountId);
    return { eventId: "7f2c9a1b00112233445566778899aabb" };
  },
};

jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => mockToken }));
jest.mock("convex/react", () => ({ useConvex: () => mockConvex, useQueries: () => ({ available: true }) }));
jest.mock("@context/convex/_generated/api", () => ({ api: { functions: { feedback: {} } } }));
jest.mock("../features/feedback/FeedbackDialog", () => ({ FeedbackDialog: () => null }));
jest.mock("../features/feedback/request", () => ({ closeFeedback: () => {}, useOpenFeedback: () => null }));
jest.mock("../features/feedback/useAccountTelemetrySync", () => ({ useAccountTelemetrySync: () => {} }));
jest.mock("../features/observability/useAppVitals", () => ({ useAppVitals: () => {} }));
jest.mock("../features/observability/timing/useSendTimings", () => ({ useSendTimings: () => {} }));
jest.mock("../features/offline/reachability", () => ({ useReachability: () => "online" }));
let mockConfirmed: string | null = null;
jest.mock("../features/observability/client", () => ({ observedUserId: () => mockConfirmed }));
jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const store = memoryStore();
  return { openStore: () => store };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { FeedbackHost } = require("../features/feedback/FeedbackHost") as typeof import("../features/feedback/FeedbackHost");
const { feedbackAccount } = require("../features/feedback/transport") as typeof import("../features/feedback/transport");
const queue = require("../features/feedback/queue") as typeof import("../features/feedback/queue");
const { moveFiledWork } = require("../features/offline/moveFiled") as typeof import("../features/offline/moveFiled");

const ADA = "k17adaaccount";
const GRACE = "k17graceaccount";
const tokenFor = (account: string) => `h.${globalThis.btoa(JSON.stringify({ sub: `${account}|k57session99` }))}.s`;

let root: Root | null = null;
/** The signed-in layout, drawn afresh for this account: null is a session still loading. */
async function open(account: string | null) {
  await leave();
  root = createRoot(document.createElement("div"));
  await become(account);
}
async function become(account: string | null) {
  mockToken = account === null ? null : tokenFor(account);
  await act(async () => root!.render(createElement(FeedbackHost)));
  await act(() => queue.drainQueue());
}
async function leave() {
  await act(async () => root?.unmount());
  root = null;
}
const write = (id: string) =>
  queue.submit(
    { clientReportId: id, account: feedbackAccount() ?? undefined, message: "It jumped back", source: "menu", screen: "/" },
    { online: true },
  );

beforeEach(() => {
  mockFiled.length = 0;
  mockCheckedAgainst.length = 0;
  mockServerUp = true;
  mockConfirmed = null;
});
afterEach(async () => {
  for (const id of ["one", "two"]) await queue.discard(id);
  await leave();
});

test("a failed report waits while another account is signed in, and goes once when its own is back", async () => {
  await open(ADA);
  mockServerUp = false;
  expect(await write("one")).toEqual({ kind: "failed", saved: true });
  mockServerUp = true;

  await leave();
  expect(feedbackAccount()).toBeNull();
  await open(GRACE);
  expect(mockFiled).toEqual([]);
  expect(await queue.queuedCount()).toBe(1);

  await open(ADA);
  await act(() => queue.drainQueue());
  expect(mockFiled).toEqual(["one"]);
  expect(await queue.queuedCount()).toBe(0);
});

test("a report waits while the session is loading, and goes as soon as the account is known", async () => {
  await open(ADA);
  mockServerUp = false;
  await write("two");
  mockServerUp = true;

  await open(null);
  expect(mockFiled).toEqual([]);
  expect(await queue.queuedCount()).toBe(1);

  mockToken = tokenFor(ADA);
  await act(async () => root!.render(createElement(FeedbackHost)));
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  expect(mockFiled).toEqual(["two"]);
});

test("the account counts as known only while the session and the server agree on it", async () => {
  await open(ADA);
  expect(feedbackAccount()).toBe(ADA);
  mockConfirmed = GRACE;
  expect(feedbackAccount()).toBeNull();
  mockConfirmed = ADA;
  expect(feedbackAccount()).toBe(ADA);
});

test("every send names its account, so the server refuses it under any other", async () => {
  await open(ADA);
  await write("one");
  mockServerUp = false;
  await write("two");
  mockServerUp = true;
  await act(() => queue.drainQueue());
  expect(mockFiled).toEqual(["one", "two"]);
  expect(mockCheckedAgainst).toEqual([ADA, ADA]);
});

test("a waiting report follows its account into the one it is joined to", async () => {
  await open(ADA);
  mockServerUp = false;
  await write("one");
  mockServerUp = true;
  await leave();
  await moveFiledWork(ADA, GRACE);
  await open(GRACE);
  await act(() => queue.drainQueue());
  expect(mockFiled).toEqual(["one"]);
  expect(mockCheckedAgainst).toEqual([GRACE]);
});

test("a send that fails across a join is saved under the account that remains", async () => {
  await open(ADA);
  mockDuringSend = async () => {
    await moveFiledWork(ADA, GRACE);
    throw new Error("no answer");
  };
  expect(await write("two")).toEqual({ kind: "failed", saved: true });
  await leave();
  await open(GRACE);
  await act(() => queue.drainQueue());
  expect(mockFiled).toEqual(["two"]);
});
