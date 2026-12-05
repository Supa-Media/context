/**
 * Comments for the reader on the Mail page fixture (`MailPageFixture.tsx`): the artboard's rows (projects/
 * doc-collaboration, part 1, `artboard-inbox-*`): a mention, an overdue delegate item, a new thread on a followed doc, a
 * fresh one, and a resolved one; each note's own text with its thread, and a pretend comments door that answers as
 * the gateway does (`apps/mcp/src/workspaceStore/serveComments.js`). Nothing here reaches a gateway.
 */

import type { CommentsAsk } from "../console/files/comments/commentsRoute";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const clock = (minutes: number) => minutesAgo(minutes).replace(/\.\d{3}Z$/, "Z");

const thread = (id: string, quote: string, lines: string[]) => ["```comments", `${id} ${JSON.stringify(quote)}`, ...lines.map((line) => `- ${line}`), "```", ""].join("\n");

export const COMMENT_NOTES: Record<string, string> = {
  "projects/doc-collaboration/about.md": [
    "# Doc collaboration",
    "",
    "Workhorse picks this up next. <!--c:k7f2-->the build starts after the Dec 8 threading launch<!--/c:k7f2-->, so the target is the week of Dec 14.",
    "",
    thread("k7f2", "the build starts after the Dec 8 threading launch", [
      `${clock(4)} @john: @Seyi can Workhorse start Monday instead? Threading looks done on my side.`,
      `${clock(2)} Grok Bot for @seyi: Seyi has the launch review on Dec 8, so I've passed this to him rather than answer it.`,
    ]),
  ].join("\n"),
  "products/pricing-page-brief.md": [
    "# Pricing page brief",
    "",
    "Pricing. <!--c:p1a2-->Annual plans get two months free<!--/c:p1a2-->, and monthly stays as it is.",
    "",
    thread("p1a2", "Annual plans get two months free", [`${clock(300)} @sayo: @Seyi is two months the right number, or should it be one?`]),
  ].join("\n"),
  "plans/q1-roadmap.md": [
    "# Q1 roadmap",
    "",
    "<!--c:q1b3-->Ship the inbox filter row by Jan 5<!--/c:q1b3-->.",
    "",
    thread("q1b3", "Ship the inbox filter row by Jan 5", [`${clock(360)} Workhorse: Should launch slip to Jan 12?`]),
  ].join("\n"),
  "website/brand-voice.md": [
    "# Brand voice",
    "",
    "The hero says: <!--c:b4c5-->Your notes are plain files you own<!--/c:b4c5-->.",
    "",
    thread("b4c5", "Your notes are plain files you own", [`${clock(60)} @lk: is “plain files” too nerdy for the hero?`]),
  ].join("\n"),
  "docs/onboarding-copy.md": [
    "# Onboarding copy",
    "",
    "Step one: <!--c:o6d7-->Connect your first AI client<!--/c:o6d7-->.",
    "",
    thread("o6d7", "Connect your first AI client", [`${clock(2 * 24 * 60 + 600)} @ada: Should this say app rather than client?`, `${clock(2 * 24 * 60 + 500)} @sayo resolved`]),
  ].join("\n"),
};

const item = (noteId: string, path: string, id: string, quote: string, text: string, from: string, minutes: number, more: Record<string, unknown> = {}) => ({
  noteId,
  path,
  thread: id,
  quote,
  text,
  from,
  at: minutesAgo(minutes),
  reason: "mention",
  unread: true,
  overdue: false,
  via: null,
  textChanged: false,
  resolved: false,
  ...more,
});

function items() {
  return [
    item("n-doc", "projects/doc-collaboration/about.md", "k7f2", "the build starts after the Dec 8 threading launch", "@Seyi can Workhorse start Monday instead?", "@john", 2),
    item("n-price", "products/pricing-page-brief.md", "p1a2", "Annual plans get two months free", "@Seyi is two months the right number, or should it be one?", "@sayo", 300, { overdue: true, bot: "grok-bot", via: "@seyi" }),
    item("n-q1", "plans/q1-roadmap.md", "q1b3", "Ship the inbox filter row by Jan 5", "Should launch slip to Jan 12?", "Workhorse", 360, { reason: "subscribed" }),
    item("n-brand", "website/brand-voice.md", "b4c5", "Your notes are plain files you own", "is “plain files” too nerdy for the hero?", "@lk", 60),
    item("n-onboard", "docs/onboarding-copy.md", "o6d7", "Connect your first AI client", "Should this say app rather than client?", "@ada", 2 * 24 * 60 + 600, { resolved: true, resolvedBy: "@sayo", unread: false, reason: "owner" }),
  ];
}

/** The door, answering as the gateway does; who has answered what is kept for the page's life. */
export function commentInboxAsk(): CommentsAsk {
  const list = items();
  const subscriptions = new Set(["projects/doc-collaboration/about.md", "plans/q1-roadmap.md"]);
  // The reader's comment email: `?email=on` on the fixture's address starts it on, for the screenshot of that state.
  let email = typeof window !== "undefined" && new URLSearchParams(window.location?.search ?? "").get("email") === "on";
  return async ({ filter = "all", follow, check, read, email: asked }) => {
    // Ada isn't in the workspace's notes: the check names her, as the gateway would.
    if (check !== undefined) return { served: true, found: true, cantOpen: check.names.filter((name) => name.replace(/^@/, "").toLowerCase() === "ada"), unknown: [] };
    let followed: boolean | undefined;
    if (follow !== undefined) {
      if (follow.mode === "subscribe") subscriptions.add(follow.path);
      if (follow.mode === "unsubscribe") subscriptions.delete(follow.path);
      if (follow.mode === "mute") for (const each of list) if (each.path === follow.path && each.thread === follow.thread) Object.assign(each, { unread: false, overdue: false });
      followed = true;
    }
    if (asked?.enabled !== undefined) email = asked.enabled;
    const said = asked === undefined ? {} : { email: { enabled: email, timeZone: asked.timeZone ?? null } };
    const counts = { total: list.length, unread: list.filter((each) => each.unread && !each.resolved).length, overdue: list.filter((each) => each.overdue).length };
    // `subscriptions`: the notes the reader subscribed to, which the bell reads.
    return { served: true, items: filter === "mail" ? [] : list.map((each) => ({ ...each, at: Date.parse(each.at) })), counts, subscriptions: [...subscriptions], ...(followed === undefined ? {} : { followed }), ...said, ...(read === undefined ? {} : { read: 1 }) };
  };
}
