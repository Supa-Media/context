/**
 * A person's chat with a Context-managed bot (SUPA-267), read off the agent-mail note they already share with it,
 * `<bot folder>/mail/<handle>.md`. The chat is a view over that note, never a second store (brief rule 1): what the
 * person sends is one mail line appended to it, and what the bot answers is its own line in the same note.
 *
 * Pure: no React, no storage. `BotChatView.tsx` draws what this returns; `useBotChat.ts` reads and writes the note.
 * The words come from Urkel's spec (`projects/bot-direct-chat/chat-ui-spec.md`, sections 1, 2 and 4).
 */

import { appendMail, parseMail, SILENT_KINDS, type MailEvent } from "@context/shared/src/mail.cjs";
import type { AppChatRow } from "../tex/chat/appChatGateway";

/** How long "sent" may stand before the line says the wake is slow (the brief's 60 s acceptance target). */
export const SLOW_WAKE_MS = 60_000;

/** Where the bot is, as the chat header and the delivery line name it (chat-ui-spec section 4). */
export type BotReach =
  /** A webhook-run bot that is idle and wakes at once. */
  | "online"
  /** A webhook-run bot whose run is live now. */
  | "working"
  /** Its runner is off or paused: it gets the message when it is back. */
  | "offline"
  /** It spent today's limit. A person's urgent wake is exempt (decision 1), so this shows only when the runner says so. */
  | "limit"
  /** Reached only at its next check-in, every `checksEvery` minutes. */
  | "checkin"
  /** Not set up to get messages yet: the composer is off. */
  | "unreachable";

/** One thing in the chat's log: a bubble (the person's or the bot's), or a centred line for anyone else in the note. */
export type BotChatEntry =
  | { readonly kind: "row"; readonly row: AppChatRow; readonly from: string }
  | { readonly kind: "system"; readonly id: string; readonly at: number; readonly text: string };

/** The delivery under the person's last sent bubble (chat-ui-spec section 4), one state at a time. */
export type BotDelivery = "sending" | "sent" | "woken" | "working" | "replied" | "failed" | "offline" | "limit" | "checkin";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A mail name's words for a centred line: `grok-bot` → "Grok bot", `@sayo` → "@sayo". */
function nameWords(from: string): string {
  if (from.startsWith("@")) return from;
  const words = from.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A mail line's time as epoch milliseconds; a line with no readable time sorts first. */
function timeOf(event: MailEvent): number {
  const at = Date.parse(event.at);
  return Number.isFinite(at) ? at : 0;
}

/**
 * The chat's log from the note's text. `me` is the reader's `@handle`; `botNames` are the names the bot signs with
 * (its mail name, and its helpers'). The reader's lines and the bot's are bubbles; anybody else's line in the same note
 * (a manager, another bot) is a centred system line, since the chat is the person and the bot (section 2). Joins,
 * leaves and the silent kinds (ack, close, topic) show nothing.
 */
export function chatEntriesOf(text: string, me: string, botNames: readonly string[], isHelper: (from: string) => boolean = () => false): BotChatEntry[] {
  const events = parseMail(text).events.filter(
    (event) => event.kind === "mail" && !(SILENT_KINDS as readonly string[]).includes(event.mailKind ?? "note"),
  );
  const out: BotChatEntry[] = [];
  for (const event of events) {
    const at = timeOf(event);
    const id = `${event.at}|${event.from}`;
    const { text: body, pics } = picturesOf((event.text ?? "").replace(/^\[topic: [^\]\n]*\] /, ""));
    const shown = pics.length === 0 ? { kind: "text" as const, text: body } : { kind: "picture" as const, text: body, pics };
    if (same(event.from, me)) {
      out.push({ kind: "row", from: event.from, row: { id, who: "me", ...shown, at } });
    } else if (botNames.some((name) => same(name, event.from)) || isHelper(event.from)) {
      out.push({ kind: "row", from: event.from, row: { id, who: "tex", ...shown, at } });
    } else {
      out.push({ kind: "system", id, at, text: `${nameWords(event.from)} added a note` });
    }
  }
  return out.sort((a, b) => atOf(a) - atOf(b));
}

const atOf = (entry: BotChatEntry) => (entry.kind === "row" ? entry.row.at : entry.at);

/** The reader's newest bubble, or null when they have sent nothing. */
export function lastMine(entries: readonly BotChatEntry[]): AppChatRow | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === "row" && entry.row.who === "me") return entry.row;
  }
  return null;
}

/** Whether the bot wrote after the reader's newest bubble. */
export function repliedAfter(entries: readonly BotChatEntry[], mine: AppChatRow): boolean {
  return entries.some((entry) => entry.kind === "row" && entry.row.who === "tex" && entry.row.at >= mine.at);
}

/**
 * Where the reader's newest message is. `woke` is the runner's word that a run started (or queued) at or after it was
 * sent; a reach that holds the message (offline, at limit, check-in) says so instead of a wake that will not come.
 */
export function deliveryOf(input: {
  readonly entries: readonly BotChatEntry[];
  readonly reach: BotReach;
  readonly sending: boolean;
  readonly failed: boolean;
  readonly woke: boolean;
}): BotDelivery | null {
  if (input.failed) return "failed";
  if (input.sending) return "sending";
  const mine = lastMine(input.entries);
  if (mine === null) return null;
  if (repliedAfter(input.entries, mine)) return "replied";
  if (input.reach === "working") return "working";
  if (input.reach === "offline") return "offline";
  if (input.reach === "limit") return "limit";
  if (input.reach === "checkin") return "checkin";
  return input.woke ? "woken" : "sent";
}

/** The delivery line's words (section 4). `at` is the send's time as drawn ("5:06 AM"). */
export function deliveryWords(
  state: BotDelivery,
  { at, bot, checksEvery, slow }: { at: string; bot: string; checksEvery?: number | null; slow?: boolean },
): string {
  switch (state) {
    case "sending":
      return "Sending…";
    case "sent":
      return `${at} · Sent${slow === true ? " · still waiting" : ""}`;
    case "woken":
      return `${at} · Delivered · ${bot} is starting`;
    case "working":
      return `${at} · ${bot} is working on it`;
    case "replied":
      return `${at} · Replied`;
    case "failed":
      return "Didn't send. Try again";
    case "offline":
      return `Sent · ${bot} is offline and gets this when it's back`;
    case "limit":
      return `Sent · ${bot} is at today's limit`;
    case "checkin":
      return `Sent · ${bot} sees this at its next check-in${checksEvery ? `, about ${checksEvery} min` : ""}`;
  }
}

/** Whether a "sent" line has waited past the wake target. */
export function slowWake(state: BotDelivery | null, sentAt: number | null, now: number): boolean {
  return state === "sent" && sentAt !== null && now - sentAt > SLOW_WAKE_MS;
}

/** The header's status line under the bot's name (section 2). */
export function headerWords(reach: BotReach, bot: string): string {
  switch (reach) {
    case "online":
      return "Online";
    case "working":
      return "Working on your message…";
    case "offline":
      return "Offline · gets this when it's back";
    case "limit":
      return "At today's limit";
    case "checkin":
      return "Checks in now and then";
    case "unreachable":
      return `${bot} isn't set up yet`;
  }
}

/** The centred line in an empty chat, or the one for a bot that can't get messages yet (section 2). `down`: its status says it is offline or its webhook fails, so no promise of when. */
export function emptyWords(reach: BotReach, bot: string, down = false): string {
  if (reach === "unreachable") return `${bot} isn't set up to get messages yet.`;
  if (down) return "No messages yet.";
  if (reach === "checkin") return `Message ${bot}. It gets your message at its next check-in.`;
  return `Message ${bot}. It gets your message right away.`;
}

/**
 * The note with the reader's chat line added: one mail line to the bot, signed with the ticket's sender and time so
 * the gateway's staged urgent row matches it (`bot_run` op `chat`, `apps/mcp/src/botRunner/appRoute.js` `chatTicket`).
 * It is an `ask`, because a chat line wants an answer. A note that doesn't exist yet starts with its title.
 */
export function withChatLine(
  current: string | null,
  line: { readonly from: string; readonly bot: string; readonly botName: string; readonly at: string; readonly text: string },
): { text: string } | { error: string } {
  const base = current === null || current === "" ? `# Mail with ${line.botName.trim()}\n` : current;
  const result = appendMail(base, { kind: "mail", from: line.from, to: line.bot, at: line.at, mailKind: "ask", text: line.text });
  if (result.error !== undefined) return { error: result.error };
  let next = base;
  for (const change of [...result.changes].sort((a, b) => b.from - a.from)) next = next.slice(0, change.from) + change.insert + next.slice(change.to);
  return { text: next };
}

/** One row of the chat list (section 1): the bot, its newest line, and how long ago. */
export interface ChatListItem {
  readonly slug: string;
  readonly name: string;
  readonly last: { readonly text: string; readonly at: number; readonly mine: boolean } | null;
  readonly unread: number;
}

/** "You: …" when the reader sent the newest line, else its words, on one line. */
export function lastLineWords(item: ChatListItem): string | null {
  if (item.last === null) return null;
  const { text, pics } = picturesOf(item.last.text.replace(/^\[topic: [^\]\n]*\] /, ""));
  const words = text.replace(/\s+/g, " ").trim() || (pics.length > 0 ? "Picture" : "");
  return item.last.mine ? `You: ${words}` : words;
}

/** The list's order: newest message first, then bots with no mail, by name (section 1). */
export function chatListOrder<T extends ChatListItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.last !== null && b.last !== null) return b.last.at - a.last.at;
    if (a.last !== null) return -1;
    if (b.last !== null) return 1;
    return a.name.localeCompare(b.name);
  });
}

/** The list's time: "5:06 AM" today, "Yesterday", else "Dec 18". */
export function listTime(at: number, now: Date): string {
  const then = new Date(at);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return then.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  return then.toLocaleDateString([], { month: "short", day: "numeric" });
}

/**
 * Where the bot is, from what the app already knows: its card says Context runs it (`managed`), the runner's state
 * when the reader may read it, and how Context reaches it otherwise (`via`, `botHealth.tsx`). A person's urgent wake is
 * exempt from the daily cap (decision 1, bounded at 30 a day by the gateway), so the live chat never says "At today's
 * limit"; that state is drawn only where the runner itself refuses.
 */
export function reachOf(input: {
  readonly managed: boolean;
  readonly runState: "idle" | "waiting" | "running" | "paused" | "off" | null;
  readonly via: "webhook" | "check" | null;
  readonly unreachable: boolean;
}): BotReach {
  if (input.managed) {
    if (input.runState === "running") return "working";
    if (input.runState === "paused" || input.runState === "off") return "offline";
    return "online";
  }
  if (input.via === "webhook") return "online";
  if (input.via === "check") return "checkin";
  return input.unreachable ? "unreachable" : "checkin";
}

/**
 * A stored picture embedded in a chat line, `![[paste-….jpg]]`: a leaf with no folder and a picture's extension, the
 * name `storeNoteImage` gives. The embed is the note's own gate: the picture is read through the note that names it
 * (`readNoteImage`, and `read_image` for a bot), so a picture in the chat is seen by exactly who sees the chat.
 */
const PICTURE_EMBED = /!\[\[([^\]\n|#/\\]+\.(?:png|jpe?g|gif|webp))(?:\|[^\]\n]*)?\]\]/gi;

/** Code the line quotes: an embed inside it is words, not a picture (a bot saying it couldn't open `![[x.jpg]]`). */
const QUOTED_OR_EMBED = new RegExp(`(\`\`\`[\\s\\S]*?\`\`\`|\`[^\`\\n]*\`)|${PICTURE_EMBED.source}`, "gi");

/** A line's pictures and the words left around them. Embeds quoted in code stay in the words. */
export function picturesOf(text: string): { text: string; pics: string[] } {
  const pics: string[] = [];
  const rest = text.replace(QUOTED_OR_EMBED, (whole: string, quoted: string | undefined, leaf: string | undefined) => {
    if (quoted !== undefined || leaf === undefined) return whole;
    pics.push(leaf);
    return "";
  });
  if (pics.length === 0) return { text, pics };
  return { text: rest.replace(/[ \t]+\n/g, "\n").trim(), pics };
}

/** The words of a line with its pictures after them, each as an embed on the line's last row. */
export function withPicturesText(text: string, leaves: readonly string[]): string {
  const embeds = leaves.map((leaf) => `![[${leaf}]]`).join(" ");
  if (embeds === "") return text;
  return text.trim() === "" ? embeds : `${text}\n${embeds}`;
}
