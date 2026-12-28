/**
 * @jest-environment jsdom
 */

/**
 * The phone drawer's comments (`phoneShell/PhoneComments.tsx`): what each waits on, and Resolve only for whoever asked or
 * an owner (SUPA-493). Fake names only.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { parseComments } from "@context/shared/src/comments.cjs";
import { PhoneComments } from "../features/console/phoneShell/PhoneComments";
import { ThemeProvider } from "../features/design/theme";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { threads } = parseComments(["```comments", 'ab12 "Friday"', "- 2026-12-27T09:00:00Z @nora: @marlow is the slip free?", "- 2026-12-27T09:05:00Z @marlow: Yes.", "```", ""].join("\n"));
afterEach(() => document.body.replaceChildren());

function show(me: string | null, moderator = false) {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => createRoot(host).render(createElement(ThemeProvider, null, createElement(PhoneComments, { threads, wanted: null, me, moderator, onReply: () => null, onResolve: () => null }))));
  return { words: host.textContent!, resolve: host.querySelector('[data-testid="phone-resolve-ab12"]') !== null };
}

describe("a thread in the phone's drawer", () => {
  test("whoever answered sees who accepts it, and has no Resolve", () => {
    const seen = show("@marlow");
    expect(seen.words).toContain("Waiting for @nora to accept the answer");
    expect(seen.resolve).toBe(false);
  });
  test("whoever asked, and an owner, have Resolve", () => {
    expect(show("@nora").resolve).toBe(true);
    expect(show("@cy", true).resolve).toBe(true);
  });
});
