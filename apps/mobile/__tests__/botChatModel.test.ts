/**
 * SUPA-267: a person's chat with a bot is read off their agent-mail note with it, never a second store. These prove the
 * log (bubbles, system lines, silent kinds hidden), the delivery line's states, the chat list's order, and that a sent
 * line is a mail line the gateway's urgent ticket matches (sender, recipient, time).
 */

import { describe, expect, test } from "@jest/globals";
import { parseMail } from "@context/shared/src/mail.cjs";
import {
  chatEntriesOf,
  chatListOrder,
  deliveryOf,
  deliveryWords,
  emptyWords,
  lastLineWords,
  picturesOf,
  reachOf,
  slowWake,
  withChatLine,
  withPicturesText,
  type BotChatEntry,
} from "../../../packages/bots/screens/chat/botChatModel";

const NOTE = [
  "# Mail with Helper Bot",
  "",
  "```mail",
  "- 2026-12-20T05:00:00.000Z @demo to helper-bot [ask]: can you check the build?",
  "- 2026-12-20T05:01:00.000Z helper-bot (Claude) joined",
  "- 2026-12-20T05:02:00.000Z helper-bot (Claude) to everyone [re 2026-12-20T05:00:00.000Z]: Green on main.",
  "- 2026-12-20T05:03:00.000Z manager-bot (Claude) to helper-bot: [topic: Heads up] keep the deploy small",
  "- 2026-12-20T05:04:00.000Z helper-bot (Claude) to everyone [ack] [re 2026-12-20T05:00:00.000Z]: noted",
  "```",
  "",
].join("\n");

describe("chatEntriesOf", () => {
  const entries = chatEntriesOf(NOTE, "@Demo", ["helper-bot"]);

  test("the reader's lines are outgoing bubbles and the bot's incoming, oldest first", () => {
    const rows = entries.flatMap((entry) => (entry.kind === "row" ? [entry.row] : []));
    expect(rows.map((row) => [row.who, row.text])).toEqual([
      ["me", "can you check the build?"],
      ["tex", "Green on main."],
    ]);
  });

  test("anyone else in the note is one centred line, and joins and acks show nothing", () => {
    const system = entries.filter((entry) => entry.kind === "system");
    expect(system.map((entry) => entry.kind === "system" && entry.text)).toEqual(["Manager bot added a note"]);
    expect(entries).toHaveLength(3);
  });
});

describe("deliveryOf", () => {
  const sentOnly: BotChatEntry[] = chatEntriesOf(NOTE.split("\n").slice(0, 4).concat("```").join("\n"), "@demo", ["helper-bot"]);
  const base = { entries: sentOnly, reach: "online" as const, sending: false, failed: false, woke: false };

  test("each state the spec names", () => {
    expect(deliveryOf(base)).toBe("sent");
    expect(deliveryOf({ ...base, woke: true })).toBe("woken");
    expect(deliveryOf({ ...base, reach: "working" })).toBe("working");
    expect(deliveryOf({ ...base, reach: "offline" })).toBe("offline");
    expect(deliveryOf({ ...base, reach: "limit" })).toBe("limit");
    expect(deliveryOf({ ...base, reach: "checkin" })).toBe("checkin");
    expect(deliveryOf({ ...base, sending: true })).toBe("sending");
    expect(deliveryOf({ ...base, failed: true })).toBe("failed");
    expect(deliveryOf({ ...base, entries: chatEntriesOf(NOTE, "@demo", ["helper-bot"]) })).toBe("replied");
    expect(deliveryOf({ ...base, entries: [] })).toBeNull();
  });

  test("the words under the bubble", () => {
    const words = (state: Parameters<typeof deliveryWords>[0], slow = false) => deliveryWords(state, { at: "5:06 AM", bot: "Helper", checksEvery: 15, slow });
    expect(words("sent")).toBe("5:06 AM · Sent");
    expect(words("sent", true)).toBe("5:06 AM · Sent · still waiting");
    expect(words("woken")).toBe("5:06 AM · Delivered · Helper is starting");
    expect(words("working")).toBe("5:06 AM · Helper is working on it");
    expect(words("replied")).toBe("5:06 AM · Replied");
    expect(words("offline")).toBe("Sent · Helper is offline and gets this when it's back");
    expect(words("limit")).toBe("Sent · Helper is at today's limit");
    expect(words("checkin")).toBe("Sent · Helper sees this at its next check-in, about 15 min");
    expect(words("failed")).toBe("Didn't send. Try again");
  });

  test("a sent line turns slow only after the 60 s wake target", () => {
    expect(slowWake("sent", 0, 60_000)).toBe(false);
    expect(slowWake("sent", 0, 60_001)).toBe(true);
    expect(slowWake("woken", 0, 120_000)).toBe(false);
  });

  test("the empty and not-reachable lines", () => {
    expect(emptyWords("online", "Helper")).toBe("Message Helper. It gets your message right away.");
    expect(emptyWords("unreachable", "Helper")).toBe("Helper isn't set up to get messages yet.");
  });
});

describe("withChatLine", () => {
  test("a send is one ask line to the bot, signed with the ticket's sender and time", () => {
    const made = withChatLine(null, { from: "@demo", bot: "helper-bot", botName: "Helper Bot", at: "2026-12-20T06:00:00.000Z", text: "hi" });
    if ("error" in made) throw new Error(made.error);
    expect(made.text.startsWith("# Mail with Helper Bot\n")).toBe(true);
    const [line] = parseMail(made.text).events;
    expect(line).toMatchObject({ from: "@demo", to: "helper-bot", at: "2026-12-20T06:00:00.000Z", mailKind: "ask", text: "hi" });
  });

  test("an existing note keeps every line and gains one at the end", () => {
    const made = withChatLine(NOTE, { from: "@demo", bot: "helper-bot", botName: "Helper Bot", at: "2026-12-20T06:00:00.000Z", text: "thanks" });
    if ("error" in made) throw new Error(made.error);
    const before = parseMail(NOTE).events.length;
    const after = parseMail(made.text).events;
    expect(after).toHaveLength(before + 1);
    expect(after[after.length - 1]).toMatchObject({ from: "@demo", text: "thanks" });
  });

  test("an empty message is refused, not written", () => {
    expect(withChatLine(NOTE, { from: "@demo", bot: "helper-bot", botName: "Helper Bot", at: "2026-12-20T06:00:00.000Z", text: "  " })).toHaveProperty("error");
  });
});

describe("the chat list", () => {
  test("newest message first, then bots with no mail by name", () => {
    const items = [
      { slug: "c", name: "Cee", last: null, unread: 0 },
      { slug: "a", name: "Ay", last: { text: "old", at: 1, mine: false }, unread: 0 },
      { slug: "b", name: "Bee", last: null, unread: 0 },
      { slug: "d", name: "Dee", last: { text: "new", at: 2, mine: true }, unread: 1 },
    ];
    expect(chatListOrder(items).map((item) => item.slug)).toEqual(["d", "a", "b", "c"]);
  });

  test("the second line says You: when the reader sent the newest", () => {
    expect(lastLineWords({ slug: "d", name: "Dee", last: { text: "on\nmy way", at: 2, mine: true }, unread: 0 })).toBe("You: on my way");
    expect(lastLineWords({ slug: "d", name: "Dee", last: null, unread: 0 })).toBeNull();
  });
});

describe("reachOf", () => {
  test("a Context-run bot reads its runner; others how Context reaches them", () => {
    const base = { managed: true, runState: "idle" as const, via: null, unreachable: false };
    expect(reachOf(base)).toBe("online");
    expect(reachOf({ ...base, runState: "running" })).toBe("working");
    expect(reachOf({ ...base, runState: "paused" })).toBe("offline");
    expect(reachOf({ ...base, runState: "off" })).toBe("offline");
    expect(reachOf({ ...base, managed: false, via: "webhook" })).toBe("online");
    expect(reachOf({ ...base, managed: false, via: "check" })).toBe("checkin");
    expect(reachOf({ ...base, managed: false, via: null, unreachable: true })).toBe("unreachable");
  });
});

describe("pictures in a chat line (Dev, 2026-12-20: \"make sure i can add images as well\")", () => {
  const leaf = "paste-0123456789abcdef.jpg";

  test("a sent line carries each picture as a note embed after its words, so the note's own image gate covers it", () => {
    expect(withPicturesText("look at this", [leaf])).toBe(`look at this\n![[${leaf}]]`);
    expect(withPicturesText("", [leaf, "paste-fedcba9876543210.png"])).toBe(`![[${leaf}]] ![[paste-fedcba9876543210.png]]`);
    expect(withPicturesText("words only", [])).toBe("words only");
  });

  test("a line's embeds become the row's pictures and leave its words", () => {
    expect(picturesOf(`look at this\n![[${leaf}]]`)).toEqual({ text: "look at this", pics: [leaf] });
    expect(picturesOf(`![[${leaf}|300]]`)).toEqual({ text: "", pics: [leaf] });
    // A link to a note, or a picture in some other folder, stays words: only a stored picture's leaf is drawn.
    expect(picturesOf("see ![[plan.md]] and ![[a/b.png]]")).toEqual({ text: "see ![[plan.md]] and ![[a/b.png]]", pics: [] });
  });

  test("an embed a bot quotes in code stays words, so its reply is not drawn as the picture", () => {
    // Torvalds' reply on Dec 21: the picture came back as a picture row and the sentence broke at the backtick.
    const said = `the message includes \`![[${leaf}]]\`, but Context could not retrieve that attachment`;
    expect(picturesOf(said)).toEqual({ text: said, pics: [] });
    const fenced = `like this:\n\`\`\`\n![[${leaf}]]\n\`\`\``;
    expect(picturesOf(fenced)).toEqual({ text: fenced, pics: [] });
    // A real embed beside a quoted one is still drawn.
    expect(picturesOf(`\`![[${leaf}]]\` is this one\n![[${leaf}]]`)).toEqual({ text: `\`![[${leaf}]]\` is this one`, pics: [leaf] });
  });

  test("the log draws a picture line as a picture row, from either side", () => {
    const note = withChatLine(null, { from: "@demo", bot: "helper-bot", botName: "Helper Bot", at: "2026-12-20T06:00:00.000Z", text: withPicturesText("what is this?", [leaf]) });
    if ("error" in note) throw new Error(note.error);
    const [entry] = chatEntriesOf(note.text, "@demo", ["helper-bot"]);
    expect(entry).toMatchObject({ kind: "row", row: { who: "me", kind: "picture", text: "what is this?", pics: [leaf] } });
  });

  test("the chat list says Picture for a line with no words", () => {
    expect(lastLineWords({ slug: "helper-bot", name: "Helper Bot", unread: 0, last: { text: `![[${leaf}]]`, at: 1, mine: true } })).toBe("You: Picture");
    expect(lastLineWords({ slug: "helper-bot", name: "Helper Bot", unread: 0, last: { text: `done\n![[${leaf}]]`, at: 1, mine: false } })).toBe("done");
  });
});
