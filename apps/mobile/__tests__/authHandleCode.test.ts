import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shouldHandleAuthCode, shouldHandleCodeHere } from "../features/auth/handleCode";

/**
 * The rule that keeps a storage connect from signing its owner out.
 *
 * `ConvexAuthProvider` redeems any `?code=` it is not told to ignore, and a
 * failed redemption **stores** the resulting sign-out. `/connect/…` routes
 * carry foreign OAuth codes, so the predicate must refuse them and admit
 * everything else — the invitation flow's emailed `?code=` really is a
 * sign-in code and must keep working.
 */
describe("whose code is it", () => {
  test("a /connect/ route's code is never auth's", () => {
    expect(shouldHandleAuthCode("/connect/google")).toBe(false);
    // The next provider under the prefix is protected before it exists.
    expect(shouldHandleAuthCode("/connect/google-drive")).toBe(false);
  });

  // Sabotage: drop the /tex line in handleCode.ts and this fails.
  test("a computer's pairing code on the Tex page is never auth's", () => {
    expect(shouldHandleAuthCode("/tex")).toBe(false);
    expect(shouldHandleAuthCode("/tex/nora")).toBe(false);
    expect(shouldHandleAuthCode("/texts/tok")).toBe(true);
    expect(shouldHandleAuthCode("/text")).toBe(true);
  });

  // Sabotage: drop the /data/github/ line in handleCode.ts and this fails.
  test("GitHub's install code on the Data callback is never auth's", () => {
    expect(shouldHandleAuthCode("/data/github/callback")).toBe(false);
    expect(shouldHandleAuthCode("/data")).toBe(true);
    expect(shouldHandleAuthCode("/data/github")).toBe(true);
    expect(shouldHandleAuthCode("/data/githubs/callback")).toBe(true);
    expect(shouldHandleAuthCode("/data/status/callback")).toBe(true);
  });

  // Sabotage: drop the /data/shopify/ line in handleCode.ts and this fails.
  test("Shopify's approval code on the Data callback is never auth's", () => {
    expect(shouldHandleAuthCode("/data/shopify/callback")).toBe(false);
    expect(shouldHandleAuthCode("/data/shopify")).toBe(true);
    expect(shouldHandleAuthCode("/data/shopifys/callback")).toBe(true);
  });

  test("everywhere else the sign-in link keeps working", () => {
    expect(shouldHandleAuthCode("/")).toBe(true);
    expect(shouldHandleAuthCode("/login")).toBe(true);
    expect(shouldHandleAuthCode("/invite")).toBe(true);
    expect(shouldHandleAuthCode("/console")).toBe(true);
  });

  test("a lookalike prefix is not the prefix", () => {
    expect(shouldHandleAuthCode("/connections")).toBe(true);
  });
});

describe("the zero-argument form the provider receives", () => {
  test("reads the live pathname", () => {
    const original = globalThis.window;
    (globalThis as { window?: unknown }).window = {
      location: { pathname: "/connect/google" },
    };
    try {
      expect(shouldHandleCodeHere()).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  });

  test("with no window (native), auth keeps its default", () => {
    const original = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      expect(shouldHandleCodeHere()).toBe(true);
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  });
});

/**
 * The wiring, pinned structurally: the predicate exists to be PASSED, and a
 * root layout that stops passing it brings the bug back with every test
 * above still green. The render path can't be mounted here (the root layout
 * pulls in expo-router's Slot), so the layout source is the assertable fact.
 */
describe("the root layout passes it", () => {
  test("SupaConvexProvider receives shouldHandleCode", () => {
    const layout = readFileSync(
      join(__dirname, "..", "app", "_layout.tsx"),
      "utf8",
    );
    expect(layout).toContain("shouldHandleCode={shouldHandleCodeHere}");
  });
});
