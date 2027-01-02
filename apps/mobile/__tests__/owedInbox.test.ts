/**
 * THE UNIFIED INBOX: AGENT MAIL'S OWED TAB (SUPA-226). What you owe, then what your team owes, read from the same
 * `project_authority { action: "owed" }` an agent calls over MCP; each row's state is plain words that say why.
 *
 * Sabotage: dropping the `ok` check in `owedFrom` fails "a refusal is no inbox"; naming the starter instead of "You"
 * fails "your own claim reads You're on it".
 */

import { describe, expect, test } from "@jest/globals";
import { INBOX_TABS } from "../../../packages/mail/screens/page/commentInbox";
import { owedCount, owedFrom, owedGroups, owedHandledLine, owedStatus, owedTitle, owedWhere, spanLabel, type OwedItem } from "../../../packages/mail/screens/page/owedInbox";
import { owedInboxAsk } from "../features/e2e/owedInboxFixture";

const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const H = 60 * 60_000;
const item = (over: Partial<OwedItem> = {}): OwedItem => ({
  id: "ob-1",
  source: "mail",
  path: "areas/ops/mail/planner.md",
  thread: "t_1",
  topic: null,
  position: { id: "pos-1", title: "Chief" },
  owedBy: "you",
  handledBy: null,
  via: "holder",
  power: null,
  openedAt: NOW - 2 * H,
  dueAt: null,
  state: "waiting",
  blockedOn: null,
  blockedUntil: null,
  overdue: false,
  startedBy: null,
  mayClaim: true,
  ...over,
});

describe("the Owed tab", () => {
  test("sits after All among the tabs", () => {
    expect(INBOX_TABS.map((tab) => tab.id)).toEqual(["all", "owed", "mail", "comments", "subscribed"]);
  });

  test("reads the gateway's answer, and a refusal is no inbox", () => {
    const body = { ok: true, yours: [item(), { id: 5 }], team: [], counts: { yours: { open: 1, working: 0, waiting: 1, overdue: 0 } }, more: false };
    const owed = owedFrom(body)!;
    expect(owed.yours).toHaveLength(1);
    expect(owedCount(owed)).toBe(1);
    expect(owedFrom({ ok: false, error: "bad-call", yours: [], team: [] })).toBeNull();
    expect(owedFrom(null)).toBeNull();
  });

  test("groups yours before your team's, leaving an empty group out", () => {
    const owed = owedFrom({ ok: true, yours: [], team: [item({ id: "ob-2", mayClaim: false })], counts: {} })!;
    expect(owedGroups(owed).map((group) => group.title)).toEqual(["Your team"]);
  });

  test("each state says why, never a bare word", () => {
    expect(owedStatus(item(), NOW)).toEqual({ words: "Waiting on you", tone: "waiting" });
    expect(owedStatus(item({ handledBy: "grok-bot" }), NOW).words).toBe("Waiting on Grok Bot");
    expect(owedStatus(item({ overdue: true, dueAt: NOW - 3 * H }), NOW)).toEqual({ words: "Overdue 3 h, on you", tone: "blocked" });
    expect(owedStatus(item({ owedBy: null }), NOW).words).toBe("Waiting on a teammate");
  });

  test("your own claim reads You're on it; a bot's names the bot", () => {
    expect(owedStatus(item({ state: "working", startedBy: "you" }), NOW)).toEqual({ words: "You're on it", tone: "track" });
    expect(owedStatus(item({ state: "working", startedBy: "muse" }), NOW).words).toBe("Muse is on it");
    expect(owedStatus(item({ state: "blocked", blockedOn: "Release lead", blockedUntil: NOW + H }), NOW)).toEqual({ words: "Blocked on Release lead", tone: "blocked" });
  });

  test("an assistant acting for you says so, with its power", () => {
    expect(owedHandledLine(item({ handledBy: "grok-bot", via: "assistant", power: "mail" }))).toBe("Grok Bot handles it for you, under mail");
    expect(owedHandledLine(item({ handledBy: "grok-bot", via: "returned" }))).toBeNull();
    expect(owedHandledLine(item())).toBeNull();
  });

  test("a row names the note, then whose it is and where it came from", () => {
    expect(owedTitle(item({ path: "projects/search/brief.md" }))).toBe("Search · Brief");
    expect(owedTitle(item({ path: "bots/grok-bot/mail/pipeline.md" }))).toBe("Grok Bot ↔ Pipeline");
    expect(owedWhere(item({ source: "review" }))).toBe("Chief · Review");
    expect(owedWhere(item({ position: null, source: "comment" }))).toBe("You · Comment");
    expect(spanLabel(5 * 60_000)).toBe("5 min");
    expect(spanLabel(50 * H)).toBe("2 days");
  });

  test("the fixture's On it turns a row to working", async () => {
    const ask = owedInboxAsk();
    await ask({ action: "claim", id: "ob-3" });
    const owed = owedFrom(await ask({ action: "owed" }))!;
    expect(owed.yours.find((each) => each.id === "ob-3")?.state).toBe("working");
    expect(owed.counts.yours.working).toBe(1);
  });
});
