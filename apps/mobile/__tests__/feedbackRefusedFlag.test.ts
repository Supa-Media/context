/**
 * @jest-environment jsdom
 */

/**
 * The refused-report notice behind its off switch (SUPA-424): the real queue
 * and the real notice, two made-up reports, a stubbed transport. Off must leave
 * the older path working: a refused report is deleted, the one behind it still
 * goes, and nothing is shown.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const { filedStore } = jest.requireActual<typeof import("../features/offline/filed")>("../features/offline/filed");
  const device = memoryStore();
  return {
    openStore: () => filedStore(device),
    openStoreAs: (account: string) => filedStore(device, account),
    openDeviceStore: () => device,
  };
});

const mockTried: string[] = [];
jest.mock("../features/feedback/transport", () => ({
  sendFeedbackReport: async (report: { clientReportId: string }) => {
    mockTried.push(report.clientReportId);
    return report.clientReportId === "refused"
      ? { kind: "rejected" }
      : { kind: "mockSent", eventId: "7f2c9a1b00112233445566778899aabb" };
  },
}));

let mockOn = true;
const mockAsked: string[] = [];
jest.mock("../features/flags/useFlag", () => ({
  useFlagOrDefaultWhereConnected: (id: string) => {
    mockAsked.push(id);
    return mockOn;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { RefusedNotice } =
  require("../features/feedback/RefusedNotice") as typeof import("../features/feedback/RefusedNotice");
const queue = require("../features/feedback/queue") as typeof import("../features/feedback/queue");
const { setCurrentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
const { FLAGS } = require("@context/shared/src/flags.cjs") as typeof import("@context/shared/src/flags.cjs");

let unmount = () => {};

beforeEach(async () => {
  setCurrentAccount("acct-a");
  await queue.forgetQueue();
  await queue.clearRefusedNotice();
  mockTried.length = 0;
  mockAsked.length = 0;
});
afterEach(() => {
  unmount();
  setCurrentAccount(null);
});

/** Two reports wait, the first one refused when the queue drains; then what the writer sees. */
async function drainWithARefusal() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  await act(async () => {
    root.render(createElement(RefusedNotice));
  });
  for (const clientReportId of ["refused", "taken"]) {
    await queue.submit(
      { clientReportId, writerId: "acct-a", message: "It jumped back", source: "menu", screen: "/console/:context" },
      { online: false },
    );
  }
  await act(async () => {
    await queue.drainQueue();
  });
  return () => document.body.querySelector('[data-testid="feedback-refused"]');
}

describe("the refused-report notice's off switch", () => {
  test("is on by default", () => {
    expect(FLAGS["app.feedback-refused-notice"]?.defaultOn).toBe(true);
  });

  test("on: the writer is told", async () => {
    mockOn = true;
    const notice = await drainWithARefusal();
    expect(mockAsked).toContain("app.feedback-refused-notice");
    expect(notice()).not.toBeNull();
  });

  test("off: the refused report is deleted, the next one still goes, and nothing is shown", async () => {
    mockOn = false;
    const notice = await drainWithARefusal();
    await act(async () => {
      await queue.drainQueue();
    });
    expect(mockTried).toEqual(["refused", "taken"]);
    expect(await queue.queuedCount()).toBe(0);
    expect(notice()).toBeNull();
  });
});
