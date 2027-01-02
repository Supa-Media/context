/**
 * A POSITION REVIEW IN THE OWED TAB (SUPA-236). A review row opens its own pane; the state says who it waits on now
 * (after a handover, a vacancy or an escalation), holds stay separate, the vote is cast on the revision the reader saw
 * as one of their positions, and a refused vote says why from the review read again.
 *
 * Sabotage: dropping `view.escalated` from `actingSeat` fails "an escalated review is decided as the seat it reached";
 * voting on any revision but the one read fails "the vote names the revision read, and its key"; letting `owedTitle`
 * read a review's id as a note path fails "a review row is titled by its topic".
 */

import { describe, expect, test } from "@jest/globals";
import { owedFrom, owedTitle } from "../../../packages/mail/screens/page/owedInbox";
import { aboutWords, actingSeat, isReviewRow, refusedWords, reviewFacts, reviewFrom, reviewState, reviewVote, ruleWords, signerWords, votedWords } from "../../../packages/mail/screens/page/reviewPane";
import { setPositionNames } from "../../../packages/mail/screens/page/positionNames";
import { owedInboxAsk } from "../features/e2e/owedInboxFixture";

const ID = "rv-0123456789abcdef0123456789abcdef";
const NOW = Date.UTC(2026, 11, 22, 15, 0, 0);
const answer = (over: Record<string, unknown> = {}) => ({ ok: true, id: ID, version: 2, topic: "Release checklist", status: "pending", revision: 4, holds: ["Finance"], reserved: false, met: 0, owed: ["pos-2"], signers: [], ...over });

describe("reading a review", () => {
  test("a refusal or a stranger's answer is no review", () => {
    expect(reviewFrom({ ok: false, error: "access" })).toBeNull();
    expect(reviewFrom({ ...answer(), status: "sideways" })).toBeNull();
    expect(reviewFrom(null)).toBeNull();
  });

  test("a review row is titled by its topic, and only an rv- path is one", () => {
    expect(isReviewRow({ source: "review", path: ID })).toBe(true);
    expect(isReviewRow({ source: "review", path: "projects/plan.md" })).toBe(false);
    expect(isReviewRow({ source: "mail", path: ID })).toBe(false);
    expect(owedTitle({ path: ID, topic: "Release checklist" })).toBe("Release checklist");
    expect(owedTitle({ path: ID, topic: null })).toBe("Review");
  });

  test("the Owed answer keeps a review's topic and the reader's positions", () => {
    const owed = owedFrom({ ok: true, positions: ["pos-1", 7], yours: [{ id: "ob-1", source: "review", path: ID, thread: "req-0", topic: "Release checklist", openedAt: NOW }], team: [], counts: {} })!;
    expect(owed.positions).toEqual(["pos-1"]);
    expect(owed.yours[0]!.topic).toBe("Release checklist");
  });
});

describe("who it waits on", () => {
  test("waiting on the position that works it, with the hold kept separate", () => {
    const view = reviewFrom(answer())!;
    expect(reviewState(view)).toEqual({ words: "Waiting on Position 2", tone: "waiting" });
    expect(reviewFacts(view, NOW)).toContain("Separate hold · Finance · approval doesn't clear it");
  });

  test("an escalated review says where it went", () => {
    const view = reviewFrom(answer({ policy: "ops/release", escalatesAt: NOW - 1, escalated: ["pos-1"] }))!;
    expect(reviewState(view).words).toBe("Waiting on Position 2 · escalated to Position 1");
    expect(reviewFacts(view, NOW)).toContain("Release rule in Ops · waited past its limit, so it went up a level");
    expect(reviewFacts(view, NOW).join(" ")).not.toContain("ops/release");
  });

  test("decided, withdrawn and returned reviews read as such", () => {
    expect(reviewState(reviewFrom(answer({ status: "approved" }))!).words).toBe("Approved · revision 4");
    expect(reviewState(reviewFrom(answer({ status: "withdrawn", withdrawn: "bot-d for pos-4" }))!).tone).toBe("done");
    expect(reviewState(reviewFrom(answer({ status: "changes-requested" }))!).words).toBe("Changes requested · back with the requester");
  });
});

describe("deciding", () => {
  test("the reader decides as their own seat on the row, a vacancy's manager, or where it escalated", () => {
    const view = reviewFrom(answer())!;
    expect(actingSeat(view, { position: { id: "pos-2" } }, ["pos-2"])).toBe("pos-2");
    expect(actingSeat(reviewFrom(answer({ owed: ["pos-1"] }))!, { position: { id: "pos-3" } }, ["pos-1"])).toBe("pos-1");
    expect(actingSeat(reviewFrom(answer({ escalated: ["pos-1"] }))!, { position: { id: "pos-3" } }, ["pos-1"])).toBe("pos-1");
    expect(actingSeat(view, { position: { id: "pos-3" } }, ["pos-9"])).toBeNull();
  });

  test("the vote names the revision read, and its key", () => {
    expect(reviewVote(reviewFrom(answer())!, "pos-2", "approve", "k1")).toEqual({ action: "vote", id: ID, position: "pos-2", revision: 4, outcome: "approve", key: "k1" });
  });

  test("after a vote: holds stay open; a refusal says why", () => {
    const before = reviewFrom(answer())!;
    expect(votedWords("approve", before, "pos-2")).toBe("Approved revision 4 as Position 2. Finance hold remains open.");
    expect(refusedWords(before, reviewFrom(answer({ revision: 5 })), "pos-2")).toBe("Revision 5 is current. Read it before you decide.");
    expect(refusedWords(before, reviewFrom(answer({ owed: ["pos-7"] })), "pos-2")).toBe("This review moved to Position 7.");
    expect(refusedWords(before, null, "pos-2")).toBe("This review is no longer yours to decide.");
  });

  test("the fixture's door: a vote on the read revision approves, and the row leaves the Owed list", async () => {
    const ask = owedInboxAsk();
    const owed = owedFrom(await ask({ action: "owed" }))!;
    const row = owed.yours.find((each) => isReviewRow(each))!;
    const view = reviewFrom(await ask({ action: "read", id: row.path }))!;
    await expect(ask(reviewVote(view, "pos-1", "approve", "k")).then(() => null)).resolves.toBeNull();
    await expect(ask(reviewVote(view, "pos-1", "approve", "k2"))).rejects.toThrow();
    expect(reviewFrom(await ask({ action: "read", id: row.path }))!.status).toBe("approved");
    expect(owedFrom(await ask({ action: "owed" }))!.yours.some((each) => each.path === row.path)).toBe(false);
  });
});

describe("plain words, never ids (UX review of 2026-12-22)", () => {
  test("a signer reads as who signed for which position, by its title", () => {
    setPositionNames(new Map([["pos-2", "Operations lead (Muse)"]]), { titles: new Map([["pos-2", "Operations lead"]]), actors: new Map([["muse", "Muse"], ["user-a", "Ari"]]) });
    expect(signerWords("muse for pos-2")).toBe("Muse for Operations lead");
    expect(signerWords("muse for user-a, under personal")).toBe("Muse for Ari · as their assistant, under the personal power");
    expect(signerWords("you for pos-2")).toBe("You for Operations lead");
    setPositionNames(new Map());
    expect(signerWords("bot-b for pos-9")).toBe("Bot B for Position 9");
  });

  test("a rule reads as its decision and area", () => {
    expect(ruleWords("growth/release")).toBe("Release rule in Growth");
    expect(ruleWords("product/ship-plan")).toBe("Ship plan rule in Product");
    expect(ruleWords("release")).toBe("Release rule");
  });

  test("what is reviewed: a link to the thread or note when the reader can open it, else nothing", () => {
    const title = (path: string) => `title of ${path}`;
    const withThread = reviewFrom(answer({ note: "inbox/mail/direct/pos-1--pos-2.md", thread: "t_b2" }))!;
    expect(aboutWords(withThread, title)).toBe("Open the thread · title of inbox/mail/direct/pos-1--pos-2.md");
    expect(aboutWords(reviewFrom(answer({ note: "projects/x/brief.md" }))!, title)).toBe("Open the note · title of projects/x/brief.md");
    const none = reviewFrom(answer({ thread: "t_b2" }))!;
    expect(none.thread).toBeNull();
    expect(aboutWords(none, title)).toBeNull();
  });
});
