/**
 * @jest-environment jsdom
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * A new account's first touch reaches the server (`features/auth/useSignupChannel.ts`): only with a session, once
 * per device, and from the signed-in layout above its gates, so a person held at the phone check or account setup
 * is still inside the server's one-hour window (Workhorse for Billy, 2026-12-01: a production sign-up from
 * `?ref=workhorse-test` stopped at the add-phone screen, where `FeedbackHost` was never mounted).
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `useSignupChannel` ignoring `enabled`: "signed out, nothing is sent and the device is not marked" fails.
 * 2. The layout calling it after the phone check's return: "the layout sends it above every gate" fails.
 */

const mockSent: unknown[] = [];
let mockWasSent = false;
let mockMarked = 0;

jest.mock("convex/react", () => ({
  useMutation: () => async (args: Record<string, unknown>) => {
    mockSent.push(args);
    return null;
  },
}));
jest.mock("@context/convex/_generated/api", () => ({ api: { functions: { signupChannels: { fromApp: "fromApp" } } } }));
jest.mock("../features/auth/firstTouch", () => ({
  firstTouch: () => ({ ref: "workhorse-test", path: "/" }),
  signupSite: () => "context",
  firstTouchSent: () => mockWasSent,
  markFirstTouchSent: () => {
    mockMarked += 1;
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useSignupChannel } = require("../features/auth/useSignupChannel") as typeof import("../features/auth/useSignupChannel");

async function run(enabled: boolean) {
  function Probe() {
    useSignupChannel({ enabled });
    return null;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());
}

beforeEach(() => {
  mockSent.length = 0;
  mockWasSent = false;
  mockMarked = 0;
});

describe("a new account's first touch", () => {
  test("with a session it is sent, ref and all, and the device is marked", async () => {
    await run(true);
    expect(mockSent).toEqual([{ touch: { ref: "workhorse-test", path: "/" }, site: "context" }]);
    expect(mockMarked).toBe(1);
  });

  test("signed out, nothing is sent and the device is not marked", async () => {
    await run(false);
    expect(mockSent).toEqual([]);
    expect(mockMarked).toBe(0);
  });

  test("a device that already sent it does not send again", async () => {
    mockWasSent = true;
    await run(true);
    expect(mockSent).toEqual([]);
  });

  test("the layout sends it above every gate: before the phone check, email gate and account setup can return", () => {
    const layout = readFileSync(join(__dirname, "../app/(app)/_layout.tsx"), "utf8");
    const call = layout.indexOf("useSignupChannel({ enabled: authed })");
    expect(call).toBeGreaterThan(-1);
    for (const gate of ["<PhoneCheckScreen", "<EmailGate", "<AccountSetupScreen", "<FeedbackHost"]) {
      const at = layout.indexOf(gate);
      expect(at).toBeGreaterThan(call);
    }
    expect(layout.indexOf('if (decision.action === "wait") return')).toBeGreaterThan(call);
  });
});
