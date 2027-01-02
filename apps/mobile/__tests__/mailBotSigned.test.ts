/**
 * A bound bot's mail line is signed with its own name (`Workhorse · @nora`, `apps/mcp/src/tools/notes/mail.js`
 * `botAppFor`; Dev, 2026-11-30: Workhorse's lines said "Claude · @nora"). Agent Mail does not repeat that name beside
 * the sender, and the bot's read receipt (named the same way, `apps/mcp/src/mail/reads.js`) finds its own line.
 *
 * Sabotage record: dropping `signsAsItself` from the header's check showed "@nora's Workhorse" beside "Workhorse".
 */

import { describe, expect, test } from "@jest/globals";
import { signsAsItself } from "../../../packages/mail/screens/page/MailMessage";
import { readerOf } from "../../../packages/mail/screens/page/receipts";

describe("a bot's own signature", () => {
  test("is said once, by the sender's name", () => {
    expect(signsAsItself("workhorse", "Workhorse · @nora")).toBe(true);
    expect(signsAsItself("grok-bot", "Grok Bot · @nora")).toBe(true);
    expect(signsAsItself("poke-nora", "Poke · @nora")).toBe(true);
  });

  test("an app's signature is still said", () => {
    expect(signsAsItself("workhorse", "Claude · @nora")).toBe(false);
    expect(signsAsItself("builder", "Claude Code · @nora")).toBe(false);
    expect(signsAsItself("workhorse", null)).toBe(false);
  });

  test("the bot's read is placed as the bot", () => {
    const reader = readerOf(
      { name: "@nora", by: "ai", clientName: "Workhorse", at: "2026-11-30T02:00:00Z" },
      [{ from: "workhorse", app: "Workhorse · @nora", at: "2026-11-30T01:00:00Z" }],
    );
    expect(reader.label).toBe("Workhorse");
    expect(reader.face).toEqual({ name: "workhorse", app: null });
  });
});
