/**
 * A bound bot's mail line is signed with its own name (`Workhorse · @seyi`, `apps/mcp/src/tools/notes/mail.js`
 * `botAppFor`; Dev, 2026-11-30: Workhorse's lines said "Claude · @seyi"). Agent Mail does not repeat that name beside
 * the sender, and the bot's read receipt (named the same way, `apps/mcp/src/mail/reads.js`) finds its own line.
 *
 * Sabotage record: dropping `signsAsItself` from the header's check showed "@seyi's Workhorse" beside "Workhorse".
 */

import { describe, expect, test } from "@jest/globals";
import { signsAsItself } from "../features/console/mailPage/MailMessage";
import { readerOf } from "../features/console/mailPage/receipts";

describe("a bot's own signature", () => {
  test("is said once, by the sender's name", () => {
    expect(signsAsItself("workhorse", "Workhorse · @seyi")).toBe(true);
    expect(signsAsItself("grok-bot", "Grok Bot · @seyi")).toBe(true);
    expect(signsAsItself("poke-seyi", "Poke · @seyi")).toBe(true);
  });

  test("an app's signature is still said", () => {
    expect(signsAsItself("workhorse", "Claude · @seyi")).toBe(false);
    expect(signsAsItself("builder", "Claude Code · @seyi")).toBe(false);
    expect(signsAsItself("workhorse", null)).toBe(false);
  });

  test("the bot's read is placed as the bot", () => {
    const reader = readerOf(
      { name: "@seyi", by: "ai", clientName: "Workhorse", at: "2026-11-30T02:00:00Z" },
      [{ from: "workhorse", app: "Workhorse · @seyi", at: "2026-11-30T01:00:00Z" }],
    );
    expect(reader.label).toBe("Workhorse");
    expect(reader.face).toEqual({ name: "workhorse", app: "Workhorse · @seyi" });
  });
});
