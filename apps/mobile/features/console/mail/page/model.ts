/**
 * The Mail page's conversations, from the notes with mail the reader may see (`/files/mail`,
 * `apps/mcp/src/live/mailNotesRoute.js`). Pure: no React, no storage.
 *
 * Three kinds, as the boards drew them (the owner, 2026-11-25):
 * - **Bot**: a note in a bot's own mail, `bots/<bot>/mail/<sender>.md` (or where bots lived first, in the Areas
 *   folder's `bots/`). About the bot itself.
 * - **Area**: a note in an area's mail, `<area>/mail/<sender>.md` inside the Areas folder. Work talk; whoever holds
 *   the area is pinged.
 * - **Note**: a ```mail block anywhere else, agents working on that note together.
 *
 * And the workspace **board** (`board.md`, `@context/shared/src/mailBoard.cjs`; agent mail v2, change 10): a note like
 * any other, pinned above the list and named "Board", where members and bots post announcements and FYIs.
 *
 * The files stay where they are; this only gathers them.
 */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { BOARD_KEPT_DAYS, isBoardPath } from "@context/shared/src/mailBoard.cjs";
import { botsFolder, botsFolderOfBot, cardSlug } from "../../files/folderPage/cards";
import { helperWords } from "../../faces/helperName";
import { positionWords } from "./positionNames";

export interface MailLast {
  readonly at: string;
  readonly from: string;
  readonly to: string | null;
  readonly used: number | null;
  readonly text: string;
}

/** One note with mail, as the gateway answers it. */
export interface MailNoteRow {
  readonly path: string;
  readonly count: number;
  readonly joined: readonly string[];
  /** The app each sender signed with, by name (`builder` → `Claude Code · @seyi`), for its face on the list. */
  readonly apps?: Readonly<Record<string, string>>;
  readonly last: MailLast | null;
  /** The newest ask nobody it went to has answered yet (`mail.cjs` `openAsk`), or null; older gateways send none. */
  readonly waiting?: MailWaiting | null;
  /** How many messages here have replies (`[re <at>]`): the threads in it. */
  readonly threads?: number;
}

/** An ask still owed an answer: who asked whom, and when. */
export interface MailWaiting {
  readonly at: string;
  readonly from: string;
  readonly to: string;
}

export type MailPlace =
  | { readonly kind: "bot"; readonly bot: string; readonly owner?: string }
  | { readonly kind: "area"; readonly area: string }
  | { readonly kind: "note" };

export interface Conversation extends MailNoteRow {
  readonly place: MailPlace;
  /** "You ↔ Finance", "Grok Bot ↔ Finance", or the note's own name. */
  readonly title: string;
  /** Who the reader writes to here: the bot, the area, or everyone on the note. */
  readonly other: string;
  /** "Area · areas/finance/mail/seyi.md". */
  readonly where: string;
  /** Whether the newest message is from someone other than the reader, after they last read it. */
  readonly fresh: boolean;
  /** Who owes the open ask here, in words ("Areas", "You", "Grok Bot"), or null when nothing is owed. */
  readonly waitingOn: string | null;
  /**
   * Every note this conversation gathers, `path` first: the mail between the same mailboxes, whichever of them it was
   * written to (`mailboxes.ts`). One note's conversation has just its own.
   */
  readonly paths?: readonly string[];
  /** The workspace board, pinned above the list. */
  readonly pinned?: boolean;
}

/** What the board's header says in place of who is in it: who reads it, and how long posts stay. */
export const BOARD_AUDIENCE = `Members and bots · posts kept ${BOARD_KEPT_DAYS} days`;

export type MailView = "all" | "waiting" | "bots" | "areas" | "notes";

export const MAIL_VIEWS: readonly { readonly id: MailView; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "waiting", label: "Waiting" },
  { id: "bots", label: "Bots" },
  { id: "areas", label: "Areas" },
  { id: "notes", label: "Notes" },
];

/** `grok-bot` → `Grok Bot`; `@seyi` stays `@seyi`. */
export function nameOf(slug: string): string {
  if (slug.startsWith("@")) return slug;
  // A seat reads as its title and holder, never `pos-20` (`positionNames.ts`); `role:cto` as its slug's words.
  const seat = positionWords(slug);
  if (seat !== null) return seat;
  if (/^role:./i.test(slug)) return nameOf(slug.slice(5));
  // A direct conversation's note (`inbox/mail/direct/pos-1--pos-20.md`, `bot-a--bot-b.md`) is its two sides.
  const pair = /^(.+?)--(.+)$/.exec(slug);
  if (pair !== null) return `${nameOf(pair[1]!.replace(/^bot-(?=.)/, ""))} ↔ ${nameOf(pair[2]!.replace(/^bot-(?=.)/, ""))}`;
  // A bot's helper shows as its bot, "Grok Bot", never as the app it runs in (`faces/helperName.ts`).
  const helper = helperWords(slug);
  if (helper !== null) return helper;
  return slug
    .split(/[-_]+/)
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Where a mail note is: a bot's own mail, an area's, or any other note. */
export function placeOf(path: string, areasRoot: string): MailPlace {
  const match = /^(.+)\/mail\/[^/]+$/.exec(path);
  if (match !== null) {
    const folder = match[1]!;
    if (areasRoot !== "" && botsFolderOfBot(areasRoot, folder) !== null) {
      // `bots/<owner>/<bot>/` (bots grouped by owner, Dev2 2026-11-28): the owner's folder name rides along.
      const rest = folder.slice(botsFolder(areasRoot).length + 1).split("/");
      return rest.length === 2 ? { kind: "bot", bot: rest[1]!, owner: rest[0]! } : { kind: "bot", bot: leaf(folder) };
    }
    if (areasRoot === "" && /^bots\/[^/]+$/.test(folder)) return { kind: "bot", bot: leaf(folder) };
    if (areasRoot !== "" && folder.startsWith(`${areasRoot}/`)) return { kind: "area", area: folder };
  }
  return { kind: "note" };
}

/**
 * A bot in an owner's folder is its mail name, which its own lines are signed with: Shyoh's Muse in `bots/shyoh/muse/`
 * signs `muse-shyoh` (`@context/shared/src/botFolders.cjs`). Until it has written there, its folder's name.
 */
function signedPlace(place: MailPlace, joined: readonly string[]): MailPlace {
  if (place.kind !== "bot" || place.owner === undefined) return place;
  const signed = joined.find((name) => name === `${place.bot}-${place.owner}`) ?? joined.find((name) => name === place.bot);
  return signed === undefined ? place : { ...place, bot: signed };
}

/** A bot's words: `muse-shyoh` in Shyoh's folder is "Shyoh's Muse"; any other mail name as `nameOf` says it. */
export function botNameOf(place: Extract<MailPlace, { kind: "bot" }>): string {
  const owner = place.owner;
  if (owner !== undefined && place.bot.endsWith(`-${owner}`)) return `${nameOf(owner)}'s ${nameOf(place.bot.slice(0, -(owner.length + 1)))}`;
  return nameOf(place.bot);
}

/** Whether `name` (a mail name or `@handle`) is the reader `me` (`@seyi`). */
export function isMe(name: string, me: string | undefined): boolean {
  if (me === undefined || me === "") return false;
  return cardSlug(name) === cardSlug(me);
}

/** The words for one side: "You", "@seyi", "Grok Bot". */
export function sideName(name: string, me: string | undefined): string {
  if (isMe(name, me)) return "You";
  return nameOf(name);
}

/**
 * The reader's last look at each note, as `at` of the newest message they had seen, and under `SINCE` when they
 * first looked on this device: older mail is not news.
 */
export type Seen = ReadonlyMap<string, string>;
export const SINCE = "\u0000since";

export function conversationsOf(rows: readonly MailNoteRow[], areasRoot: string, me: string | undefined, seen: Seen = new Map()): Conversation[] {
  return rows.map((row) => {
    const place = signedPlace(placeOf(row.path, areasRoot), row.joined);
    // A person's note is named without the @ (`mail/shyoh.md`); who joined says which it was.
    const slug = withoutTextExtension(leaf(row.path));
    const sender = row.joined.find((name) => cardSlug(name) === slug) ?? slug;
    const title =
      place.kind === "bot"
        ? `${sideName(sender, me)} ↔ ${botNameOf(place)}`
        : place.kind === "area"
          ? `${sideName(sender, me)} ↔ ${nameOf(leaf(place.area))}`
          : nameOf(withoutTextExtension(leaf(row.path)));
    const kind = place.kind === "bot" ? "Bot" : place.kind === "area" ? "Area" : "Note";
    const other = place.kind === "bot" ? botNameOf(place) : place.kind === "area" ? nameOf(leaf(place.area)) : "everyone on this note";
    const last = row.last;
    const fresh = last !== null && !isMe(last.from, me) && (seen.get(row.path) ?? seen.get(SINCE) ?? "") < last.at;
    if (isBoardPath(row.path)) return { ...row, place, title: "Board", other: "everyone in this workspace", where: `Board · ${row.path}`, fresh, waitingOn: null, pinned: true };
    return { ...row, place, title, other, where: `${kind} · ${row.path}`, fresh, waitingOn: waitingOnOf(row.waiting ?? null, place, sender, me) };
  });
}

/**
 * Who owes an open ask, as a seat where there is one (Dev, 2026-11-28: "mailing the President, not Barack"): an ask
 * to a name is owed by that name; one to everyone in an area's mail from outside it is owed by the area, and one from
 * inside it by the sender the note is named for. Elsewhere "a reply".
 */
export function waitingOnOf(waiting: MailWaiting | null, place: MailPlace, sender: string, me: string | undefined): string | null {
  if (waiting === null) return null;
  if (waiting.to !== "everyone") return sideName(waiting.to, me);
  if (place.kind === "area") return cardSlug(waiting.from) === cardSlug(sender) ? nameOf(leaf(place.area)) : sideName(sender, me);
  if (place.kind === "bot") return cardSlug(waiting.from) === place.bot ? sideName(sender, me) : botNameOf(place);
  return "a reply";
}

/** How many conversations hold an ask still owed an answer: the Waiting view's count. */
export function waitingCount(conversations: readonly Conversation[]): number {
  return conversations.filter((each) => each.waitingOn !== null).length;
}

export interface MailGroup {
  readonly key: string;
  readonly title: string;
  readonly conversations: readonly Conversation[];
}

/**
 * The list for one view, newest first. All is one group; Bots groups by bot, each bot's own mail first and then the
 * area mail it wrote in; Areas groups by area; Notes is every other note with mail.
 */
export function groupsFor(view: MailView, conversations: readonly Conversation[]): MailGroup[] {
  const newest = [...conversations].sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? "") || a.path.localeCompare(b.path));
  if (view === "all") {
    // The board is pinned above everything else, and only here and on All (`inboxList.ts`).
    const pinned = newest.filter((each) => each.pinned === true);
    const rest = newest.filter((each) => each.pinned !== true);
    return [...pinnedGroup(pinned), ...(rest.length === 0 ? [] : [{ key: "all", title: pinned.length === 0 ? "" : "Recent", conversations: rest }])];
  }
  if (view === "waiting") {
    // The longest waiting first: the ask owed longest is the one to chase.
    const owed = newest.filter((each) => each.waiting && each.waitingOn !== null).sort((a, b) => (a.waiting?.at ?? "").localeCompare(b.waiting?.at ?? ""));
    return owed.length === 0 ? [] : [{ key: "waiting", title: "", conversations: owed }];
  }
  if (view === "notes") {
    const notes = newest.filter((each) => each.place.kind === "note");
    return notes.length === 0 ? [] : [{ key: "notes", title: "", conversations: notes }];
  }
  if (view === "areas") {
    const byArea = new Map<string, Conversation[]>();
    for (const each of newest) if (each.place.kind === "area") byArea.set(each.place.area, [...(byArea.get(each.place.area) ?? []), each]);
    return [...byArea].map(([area, list]) => ({ key: area, title: area.split("/").slice(1).map(nameOf).join(" / ") || nameOf(area), conversations: list }));
  }
  const bots = new Set<string>();
  for (const each of newest) if (each.place.kind === "bot") bots.add(each.place.bot);
  const out: MailGroup[] = [];
  for (const bot of bots) {
    const own = newest.filter((each) => each.place.kind === "bot" && each.place.bot === bot);
    const inAreas = newest.filter((each) => each.place.kind === "area" && each.joined.some((name) => cardSlug(name) === bot));
    const place = own[0]?.place;
    out.push({ key: bot, title: place?.kind === "bot" ? botNameOf(place) : nameOf(bot), conversations: [...own, ...inAreas] });
  }
  return out;
}

/** The Pinned group, or none: the board, above the list. */
export function pinnedGroup(pinned: readonly Conversation[]): MailGroup[] {
  return pinned.length === 0 ? [] : [{ key: "pinned", title: "Pinned", conversations: pinned }];
}

/** How many conversations have something new for the reader: the rail's dot. */
export function freshCount(conversations: readonly Conversation[]): number {
  return conversations.filter((each) => each.fresh).length;
}

/** A bot conversation's card, `bots/<bot>/about.md` beside its `mail/` folder, where its logo is named; else null. */
export function botCardOf(conversation: Pick<Conversation, "path" | "place">): string | null {
  if (conversation.place.kind !== "bot") return null;
  const folder = conversation.path.replace(/\/mail\/[^/]+$/, "");
  return folder === conversation.path ? null : `${folder}/about.md`;
}

/** The `avatar:` a card's front matter names (the logo's leaf beside the card), or "" when it names none. */
export function avatarOf(text: string, scheme: "light" | "dark" = "light"): string {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const field = (key: string) => (new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(head)?.[1]?.trim() ?? "").replace(/^["']|["']$/g, "").trim();
  // A dark screen draws the card's `avatar-dark:` when it names one (Dev, 2026-11-27).
  const dark = scheme === "dark" ? field("avatar-dark") : "";
  return dark !== "" ? dark : field("avatar");
}

/** Whether a mail name is a person (`@seyi`) rather than an agent or bot (`grok-bot`, `claude`). */
export function isPersonName(name: string): boolean {
  return name.startsWith("@");
}

/** One message as the thread draws it: whether it opens a new run (a header with face and name) or a new day. */
export interface MessageLine<T> {
  readonly event: T;
  readonly header: boolean;
  readonly day: string | null;
}

/** Five minutes: a second message from the same person inside it sits under the first one's header, Slack style. */
const RUN_MS = 5 * 60 * 1000;

/**
 * The thread as runs (Dev2, 2026-11-26: "a more slack style of messages instead of a left right message bubble
 * style"): every message left-aligned, a header with face, name and time when the sender changes, a gap passes or the
 * day turns, and a day line between days.
 */
export function messageLines<T extends { readonly from: string; readonly at: string }>(events: readonly T[], now: number = Date.now()): MessageLine<T>[] {
  const out: MessageLine<T>[] = [];
  let lastDay = "";
  let last: T | null = null;
  for (const event of events) {
    const time = Date.parse(event.at);
    const day = Number.isNaN(time) ? "" : new Date(time).toDateString();
    const newDay = day !== "" && day !== lastDay;
    const gap = last === null || Number.isNaN(time) || time - Date.parse(last.at) > RUN_MS;
    const header = newDay || gap || last === null || cardSlug(last.from) !== cardSlug(event.from);
    out.push({ event, header, day: newDay ? dayLabel(time, now) : null });
    if (day !== "") lastDay = day;
    last = event;
  }
  return out;
}

/** "Today", "Yesterday", or "Mon, Nov 24". */
export function dayLabel(time: number, now: number = Date.now()): string {
  const day = new Date(time).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  if (day === new Date(now - 86_400_000).toDateString()) return "Yesterday";
  return new Date(time).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** A clock time alone, "6:10 PM", for a message header and the hover time of a message under it. */
export function clockLabel(at: string): string {
  const time = Date.parse(at);
  return Number.isNaN(time) ? "" : new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** How long an ask has waited, short: "4 h", "12 min", "yesterday" (the artboards drop "ago" beside the row's time). */
export function waitedFor(label: string): string {
  return label.replace(/ ago$/, "");
}
