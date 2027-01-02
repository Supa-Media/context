/**
 * EVERY COMMENT REACHES SOMEONE: AGENT MAIL LISTS THE COMMENTS FOR YOU (projects/doc-collaboration, part 1).
 *
 * The tabs are All · Mail · Comments N · Subscribed. N counts items still unread, which only a reply or a resolve
 * clears; Subscribed lists what following a doc brought; a row says who said what, "New thread ·" first when a
 * subscription brought it, and an overdue delegate item says who has it and for how long.
 *
 * Sabotage: counting resolved items in `unreadCount` fails "the count is unread items only".
 */

import { describe, expect, test } from "@jest/globals";
import {
  answered,
  commentInboxAnswer,
  commentKey,
  commentRowLabel,
  commentsFor,
  docTitle,
  matchesQuery,
  mentionParts,
  overdueLine,
  resolvedLine,
  rowLine,
  unreadCount,
  viaSubscription,
  type CommentInboxItem,
} from "../../../packages/mail/screens/page/commentInbox";
import { allGroups, commentGroups } from "../../../packages/mail/screens/page/inboxList";
import { itemThread, withThreadEvent } from "../../../packages/mail/screens/page/commentThread";
import type { Conversation } from "../../../packages/mail/screens/page/model";
import { cantMention, commentsUrl, refusedHandles, type CommentsAsk } from "../features/console/files/comments/commentsRoute";
import { withAccess } from "../features/console/files/comments/mentions";
import { subscribedTo } from "../features/console/files/comments/useNoteSubscription";

const NOW = Date.parse("2026-12-03T15:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const item = (over: Partial<CommentInboxItem>): CommentInboxItem => ({
  noteId: "n1",
  path: "projects/doc-collaboration/about.md",
  thread: "k7f2",
  quote: "the build starts after the Dec 8 threading launch",
  text: "@Nora can Workhorse start Monday instead?",
  from: "@john",
  at: ago(2),
  reason: "mention",
  unread: true,
  overdue: false,
  via: null,
  bot: null,
  resolved: false,
  resolvedBy: null,
  textChanged: false,
  ...over,
});

const ITEMS = [
  item({}),
  item({ noteId: "n2", path: "products/pricing-page-brief.md", thread: "p1", at: ago(300), overdue: true, bot: "grok-bot", via: "@nora" }),
  item({ noteId: "n3", path: "plans/q1-roadmap.md", thread: "q1", at: ago(360), reason: "subscribed", from: "Workhorse", text: "Should launch slip to Jan 12?" }),
  item({ noteId: "n4", path: "docs/onboarding-copy.md", thread: "o1", at: ago(3 * 24 * 60), unread: true, resolved: true, resolvedBy: "@tess" }),
  item({ noteId: "n5", path: "docs/brand-voice.md", thread: "b1", at: ago(60), reason: "following", unread: false }),
];

describe("the gateway's answer", () => {
  test("is read defensively: a bad item is dropped, an unknown reason reads as a mention, counts fall back", () => {
    const read = commentInboxAnswer({
      served: true,
      items: [{ noteId: "n1", path: "a.md", thread: "k7f2", at: ago(1), reason: "gossip", unread: true, via: "", bot: "grok-bot" }, { path: "no-id.md" }, null],
      counts: { total: 7, unread: -1 },
    });
    expect(read?.items).toHaveLength(1);
    expect(read?.items[0]).toMatchObject({ reason: "mention", unread: true, via: null, bot: "grok-bot", overdue: false, quote: "" });
    expect(read?.counts).toEqual({ total: 7, unread: 1, overdue: 0 });
    expect(commentInboxAnswer({ served: false })).toBeNull();
    expect(commentInboxAnswer(null)).toBeNull();
  });

  test("reads the gateway's milliseconds as a time", () => {
    const read = commentInboxAnswer({ served: true, items: [{ noteId: "n1", path: "a.md", thread: "k7f2", at: NOW }] });
    expect(read?.items[0]?.at).toBe(new Date(NOW).toISOString());
  });

  test("the door is addressed by the workspace's name, and the bell only says what the door says", () => {
    expect(commentsUrl("https://gateway.example.test/mcp", "supa")).toBe("https://gateway.example.test/@supa/files/comments");
    expect(commentsUrl("https://gateway.example.test/mcp", "../x")).toBeNull();
    expect(commentsUrl("not a url", "supa")).toBeNull();
    expect(subscribedTo({ served: true, subscriptions: ["a.md"] }, "a.md")).toBe(true);
    expect(subscribedTo({ served: true, subscriptions: ["a.md"] }, "b.md")).toBe(false);
    expect(subscribedTo({ served: true, items: [] }, "a.md")).toBeNull();
  });

  test("the mention check marks who the door refuses, can't-open and unknown alike, in batches of ten, and never a bot", async () => {
    expect(refusedHandles({ served: true, found: true, cantOpen: ["@Ada"], unknown: ["@stranger"] })).toEqual(["ada", "stranger"]);
    expect(refusedHandles({ served: false })).toBeNull();
    const calls: (readonly string[])[] = [];
    const ask: CommentsAsk = async (call) => (calls.push(call.check!.names), { served: true, found: true, cantOpen: call.check!.names.filter((name) => name === "p11"), unknown: [] });
    const handles = Array.from({ length: 12 }, (_, at) => `p${at}`);
    expect([...(await cantMention(ask, "a.md", handles))!]).toEqual(["p11"]);
    expect(calls.map((names) => names.length)).toEqual([10, 2]);
    expect(await cantMention(async () => null, "a.md", ["ada"])).toBeNull();
    const people = [
      { handle: "@ada", name: "Ada" },
      { handle: "@ada", name: "Ada's bot", kind: "bot" as const },
      { handle: "@tess", name: "Tess", delegate: "Billy" },
    ];
    expect(withAccess(people, new Set(["ada"])).map((each) => each.cantOpen === true)).toEqual([true, false, false]);
    expect(withAccess(people, null)).toEqual(people);
  });
});

describe("the tabs", () => {
  test("Comments lists every item newest first; Subscribed what following brought; Mail none", () => {
    expect(commentsFor("comments", ITEMS).map((each) => each.thread)).toEqual(["k7f2", "b1", "p1", "q1", "o1"]);
    expect(commentsFor("subscribed", ITEMS).map((each) => each.thread)).toEqual(["b1", "q1"]);
    expect(commentsFor("mail", ITEMS)).toEqual([]);
    expect(commentGroups("subscribed", [])).toEqual([]);
  });

  test("the count is unread items only, never a resolved one", () => {
    expect(unreadCount(ITEMS)).toBe(3);
    expect(unreadCount(answered(ITEMS, commentKey(ITEMS[0]!), null))).toBe(2);
    expect(answered(ITEMS, commentKey(ITEMS[1]!), true).find((each) => each.thread === "p1")).toMatchObject({ unread: false, overdue: false, resolved: true });
  });

  test("All holds mail and comments, newest first, under Today and Earlier", () => {
    const mail = { path: "areas/finance/mail/nora.md", last: { at: ago(4) } } as unknown as Conversation;
    const groups = allGroups([mail], ITEMS, NOW);
    expect(groups.map((group) => group.title)).toEqual(["Today", "Earlier"]);
    expect(groups[0]!.entries.map((entry) => entry.kind)).toEqual(["comment", "mail", "comment", "comment", "comment"]);
    expect(groups[1]!.entries.map((entry) => entry.key)).toEqual([commentKey(ITEMS[3]!)]);
  });
});

describe("a row's words", () => {
  test("title, line 2, overdue, resolved and the accessibility label", () => {
    expect(docTitle("projects/doc-collaboration/about.md")).toBe("Doc collaboration");
    expect(docTitle("products/pricing-page-brief.md")).toBe("Pricing page brief");
    expect(docTitle("x/notes.md", "Better design docs")).toBe("Better design docs");
    expect(rowLine(ITEMS[0]!)).toBe("John: @Nora can Workhorse start Monday instead?");
    expect(rowLine(ITEMS[2]!)).toBe("New thread · Workhorse: Should launch slip to Jan 12?");
    expect(overdueLine(ITEMS[1]!, NOW)).toBe("With Grok Bot · overdue 5 h");
    expect(overdueLine(ITEMS[0]!, NOW)).toBeNull();
    expect(resolvedLine(ITEMS[3]!)).toBe("Resolved by Tess");
    expect(commentRowLabel(ITEMS[1]!, null, NOW)).toBe("Pricing page brief, comment from John, new, overdue 5 h");
    expect(commentRowLabel(ITEMS[3]!, null, NOW)).toBe("Onboarding copy, comment from John");
  });

  test("Unsubscribe is offered only where a subscription to the doc brought the item", () => {
    expect(ITEMS.filter(viaSubscription).map((each) => each.thread)).toEqual(["q1"]);
  });

  test("mentions are their own parts; an email address is not one", () => {
    expect(mentionParts("@Nora can you, cc ada@example.test")).toEqual([
      { text: "@Nora", mention: true },
      { text: " can you, cc ada@example.test", mention: false },
    ]);
  });

  test("a search finds a comment by its words, its quote, its doc or from:name", () => {
    expect(matchesQuery(ITEMS[0]!, "workhorse")).toBe(true);
    expect(matchesQuery(ITEMS[0]!, "threading launch")).toBe(true);
    expect(matchesQuery(ITEMS[0]!, "doc collab")).toBe(true);
    expect(matchesQuery(ITEMS[0]!, "from:jo")).toBe(true);
    expect(matchesQuery(ITEMS[0]!, "from:tess")).toBe(false);
  });
});

describe("the item's thread", () => {
  const NOTE = [
    "# Doc collaboration",
    "",
    "Timing: <!--c:k7f2-->the build starts after the Dec 8 threading launch<!--/c:k7f2-->, so the target is the week of Dec 14. Then more.",
    "",
    "```comments",
    'k7f2 "the build starts after the Dec 8 threading launch"',
    "- 2026-12-03T14:42:00Z @john: @Nora can Workhorse start Monday instead?",
    "- 2026-12-03T14:44:00Z Grok Bot for @nora: Nora has the launch review on Dec 8.",
    "```",
    "",
  ].join("\n");

  test("reads the messages, the heading and the sentence around the words", () => {
    const read = itemThread(NOTE, "k7f2")!;
    expect(read.heading).toBe("Doc collaboration");
    expect(read.messages.map((each) => each.author)).toEqual(["@john", "Grok Bot for @nora"]);
    expect(read.context).toEqual({ before: "Timing: ", words: "the build starts after the Dec 8 threading launch", after: ", so the target is the week of Dec 14." });
    expect(itemThread(NOTE, "zzzz")).toBeNull();
  });

  test("a reply and a resolve are written into the note as the margin writes them", () => {
    const replied = withThreadEvent(NOTE, "k7f2", "@nora", "comment", "Monday works.");
    if (!("text" in replied)) throw new Error(replied.error);
    expect(itemThread(replied.text, "k7f2")!.messages.at(-1)).toMatchObject({ author: "@nora", text: "Monday works." });
    const closed = withThreadEvent(replied.text, "k7f2", "@nora", "resolved");
    if (!("text" in closed)) throw new Error(closed.error);
    expect(itemThread(closed.text, "k7f2")!.thread.status).toBe("resolved");
    expect(withThreadEvent(closed.text, "k7f2", "@nora", "resolved")).toHaveProperty("error");
  });
});
