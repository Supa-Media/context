/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * When a waiting report is tried again: as the app opens, as the device
 * reconnects, and every so often while the app stays open. The last is for a
 * report that failed while online, which nothing else would send until the app
 * was next opened.
 */

const mockDrain = jest.fn();
let mockReachability = "online";
let mockCanReport = true;

let mockFlag: boolean | undefined;
const mockSetKeep = jest.fn();
const mockRecall = jest.fn(async () => {});
jest.mock("../features/flags/useFlag", () => ({ useFlagAnswer: () => mockFlag }));
jest.mock("../features/feedback/queue", () => ({
  drainQueue: () => mockDrain(),
  setKeepOtherReports: (on: boolean) => mockSetKeep(on),
  recallKeepOtherReports: () => mockRecall(),
}));
jest.mock("../features/feedback/transport", () => ({
  useCanSendFeedback: () => mockCanReport,
  useFeedbackTransport: () => {},
}));
jest.mock("../features/feedback/request", () => ({ closeFeedback: () => {}, useOpenFeedback: () => null }));
jest.mock("../features/feedback/FeedbackDialog", () => ({ FeedbackDialog: () => null }));
jest.mock("../features/feedback/useAccountTelemetrySync", () => ({ useAccountTelemetrySync: () => {} }));
jest.mock("../features/observability/useAppVitals", () => ({ useAppVitals: () => {} }));
jest.mock("../features/observability/timing/useSendTimings", () => ({ useSendTimings: () => {} }));
jest.mock("../features/offline/reachability", () => ({ useReachability: () => mockReachability }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { FeedbackHost, RETRY_EVERY_MS } =
  require("../features/feedback/FeedbackHost") as typeof import("../features/feedback/FeedbackHost");

let root: Root;
const draw = () => act(() => root.render(createElement(FeedbackHost)));

beforeEach(() => {
  jest.useFakeTimers();
  mockDrain.mockClear();
  mockSetKeep.mockClear();
  mockRecall.mockClear();
  mockFlag = undefined;
  mockReachability = "online";
  mockCanReport = true;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

describe("trying a waiting report again", () => {
  test("as the app opens, then every so often while it stays open", () => {
    draw();
    expect(mockDrain).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(RETRY_EVERY_MS);
    expect(mockDrain).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(RETRY_EVERY_MS);
    expect(mockDrain).toHaveBeenCalledTimes(3);
  });

  test("not while offline, and at once when the device is back", () => {
    mockReachability = "offline";
    draw();
    jest.advanceTimersByTime(RETRY_EVERY_MS * 2);
    expect(mockDrain).not.toHaveBeenCalled();
    mockReachability = "online";
    draw();
    expect(mockDrain).toHaveBeenCalledTimes(1);
  });

  test("not where the server takes no reports, and not after the app has gone", () => {
    mockCanReport = false;
    draw();
    jest.advanceTimersByTime(RETRY_EVERY_MS);
    expect(mockDrain).not.toHaveBeenCalled();
    mockCanReport = true;
    draw();
    act(() => root.unmount());
    jest.advanceTimersByTime(RETRY_EVERY_MS * 3);
    expect(mockDrain).toHaveBeenCalledTimes(1);
    root = createRoot(document.createElement("div"));
  });
});

describe("telling the queue what a sign-out keeps", () => {
  test("nothing until the flag answers, only the last answer recalled; then the answer", () => {
    draw();
    expect(mockRecall).toHaveBeenCalledTimes(1);
    expect(mockSetKeep).not.toHaveBeenCalled();
    mockFlag = true;
    draw();
    expect(mockSetKeep).toHaveBeenLastCalledWith(true);
  });
});
