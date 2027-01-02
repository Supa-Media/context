/**
 * Read receipts on Agent Mail (Dev, 2026-11-26: "show read receipts whenever an agent reads a mail", "whenever a mail
 * is read"; boards approved the same day). Pure: no React.
 *
 * The workspace keeps, per note, each reader's last read (`apps/mcp/src/workspaceStore/mailReads.js`): a person by
 * their `@handle`, an AI client by the name it registered (or, bound as a bot, the bot's name) and whose it is. A
 * receipt names the bot, a person's own read the person, and an AI bound as no bot "@seyi (unbound)", by the person's
 * face faded in a dashed ring: never "@seyi's Cursor", and never the person's plain handle, which is how the person
 * themselves reads (Seyi, 2026-12-05; `faces/botIdentity.ts`). Here each reader's receipt is placed under
 * the newest message it had read by then, never one it wrote itself, so it moves down as it reads on. The reader's
 * own reads are never shown. Under the reader's own newest message, when it is the last word and nobody else has read
 * it yet, "Not read yet".
 */

import { splitApp } from "@context/shared/src/mail.cjs";
import { botIdentityFor, isAppName, unboundName } from "@context/mail/host/faces";
import { isMe, nameOf } from "./model";

/** One reader's last read of a note's mail, as `/files/mail` `{read}` answers it. */
export interface MailRead {
  readonly name: string | null;
  readonly by: "person" | "ai";
  readonly clientName: string | null;
  /** The bot's mail name, when the gateway says the reader was one. */
  readonly bot?: string | null;
  readonly at: string;
}

/** A message as the thread holds it: who wrote it, signed with which app, and when. */
export interface ReceiptMessage {
  readonly from: string;
  readonly app?: string | null;
  readonly at: string;
}

/** Who read, as the receipt names and draws them. */
export interface Reader {
  /** "Grok Bot", "@shyoh": a bot by its own name, else the person; never the app it read through. */
  readonly label: string;
  /** The mail name its face is drawn by, and the app it signs with: a sender in this mail, else its own name. */
  readonly face: { readonly name: string; readonly app: string | null };
  /** An AI read bound as no bot: the person whose grant it is on, drawn faded in the unbound ring, never as them. */
  readonly unbound?: string;
  readonly at: number;
}

/** Under one message: who had read it last, and when the newest of them did. */
export interface Receipt {
  readonly readers: readonly Reader[];
  readonly at: number;
}

export type Receipts = ReadonlyMap<number, Receipt | "unread">;

/** The sender in this mail an AI read was, by the app it signs with and whose it is; null when none matches. */
function senderOf(read: MailRead, messages: readonly ReceiptMessage[]): ReceiptMessage | null {
  if (read.by !== "ai" || read.clientName === null) return null;
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at]!;
    const signed = splitApp(message.app ?? null);
    if (signed.app !== null && signed.app.toLowerCase() === read.clientName.toLowerCase() && (signed.owner === null || read.name === null || signed.owner === read.name)) return message;
  }
  return null;
}

/** How one read is named and drawn. */
export function readerOf(read: MailRead, messages: readonly ReceiptMessage[]): Reader {
  const at = Date.parse(read.at);
  if (read.by === "person") return { label: read.name ?? "Someone", face: { name: read.name ?? "@someone", app: null }, at };
  // The bot it was: by the gateway's key, else the name it read under when that is one of this workspace's bots.
  const bot = botIdentityFor(read.bot) ?? botIdentityFor(read.clientName);
  if (bot !== undefined) return { label: bot.name, face: { name: bot.name, app: null }, at };
  const sender = senderOf(read, messages);
  if (sender !== null && !isAppName(nameOf(sender.from))) return { label: nameOf(sender.from), face: { name: sender.from, app: null }, at };
  const client = read.clientName ?? "";
  // A bound bot reads under its own name (`mail/reads.js`); an app's name is the person's own connection.
  if (client !== "" && !isAppName(client)) return { label: client, face: { name: client, app: null }, at };
  // An AI on its person's grant that no bot says it is: "@seyi (unbound)", never "@seyi", which is the person's own read.
  if (read.name !== null) return { label: unboundName(read.name), face: { name: read.name, app: null }, unbound: read.name, at };
  return { label: "An agent", face: { name: "An agent", app: null }, at };
}

/** Each message's receipt, by its index in `messages` (oldest first). */
export function receiptsFor(messages: readonly ReceiptMessage[], reads: readonly MailRead[], me: string | undefined): Receipts {
  const out = new Map<number, Receipt | "unread">();
  const times = messages.map((message) => Date.parse(message.at));
  let newestOther = -Infinity;
  for (const read of reads) {
    if (read.by === "person" && read.name !== null && isMe(read.name, me)) continue;
    const reader = readerOf(read, messages);
    if (!Number.isFinite(reader.at)) continue;
    const self = read.by === "ai" ? senderOf(read, messages)?.from ?? null : read.name;
    let under = -1;
    for (let at = messages.length - 1; at >= 0; at -= 1) {
      if (times[at]! <= reader.at && messages[at]!.from !== self) {
        under = at;
        break;
      }
    }
    if (under < 0) continue;
    newestOther = Math.max(newestOther, reader.at);
    const was = out.get(under);
    const readers = was !== undefined && was !== "unread" ? [...was.readers, reader] : [reader];
    out.set(under, { readers: readers.sort((a, b) => b.at - a.at), at: Math.max(reader.at, was !== undefined && was !== "unread" ? was.at : -Infinity) });
  }
  const last = messages.length - 1;
  if (last >= 0 && isMe(messages[last]!.from, me) && !(newestOther >= times[last]!) && !out.has(last)) out.set(last, "unread");
  return out;
}

/** "Read by Grok Bot", "Read by Finance and @seyi", "Read by Finance, @seyi and 2 others". */
export function readByWords(readers: readonly Reader[]): string {
  const names = readers.map((reader) => reader.label);
  if (names.length <= 1) return `Read by ${names.join("")}`;
  if (names.length === 2) return `Read by ${names[0]} and ${names[1]}`;
  if (names.length === 3) return `Read by ${names[0]}, ${names[1]} and ${names[2]}`;
  return `Read by ${names[0]}, ${names[1]} and ${names.length - 2} others`;
}
