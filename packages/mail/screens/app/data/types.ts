/**
 * The shapes Agent Mail is drawn from: the five reads, the live frames and the actions (SUPA-292). The page takes them
 * through `MailPorts`, so what answers (the gateway, or the made-up mail in `fake/`) is chosen by whoever mounts it.
 */

import type { BotSign } from "@context/shared/src/botSign.cjs";

import type { Aside } from "./aside";
import type { Ends } from "./ends";
import type { MailState } from "./held";

/** What an answer said: done, or that it can't be. */
export type Answered = "done" | "cant";

/** One side of a chat: a bot or a person, and the position they hold. */
export interface MailParty {
  id: string;
  name: string;
  /** The position's title, or "" for someone who holds none. */
  seat: string;
  /** An app is one nobody has made a bot: it has no card and holds no position. */
  kind: "bot" | "person" | "app";
}

/** Everyone an answer names by id, so nothing here guesses a name from one. */
export type PeopleMap = Readonly<Record<string, MailParty>>;

/** One page of a read: at most 50, and where the next page starts. */
export interface Paged {
  next: string | null;
  people?: PeopleMap;
}

export type MailView = "inbox" | "team";
/** Whose chat a row is: the reader's own people, by the org chart, or anyone else's. */
export type ChatSection = "bosses" | "peers" | "directs" | "others";

export interface ChatRow {
  chat: string;
  /** The other side in Inbox; both sides in Team. */
  with: MailParty[];
  /** The note's own title, for a chat kept on one; null or absent for one between two sides. */
  title?: string | null;
  /** A group chat, and whether the reader is in it; absent for any other chat, and for a group whose members no read has said. */
  group?: { in: boolean };
  section: ChatSection;
  /** The section the reader put it in ("Design crew"); absent for any other chat. */
  filed?: string;
  /** The path of its newest mail's note, which its address is written with; null where there is no mail yet. */
  note?: string | null;
  /** "" for one of the reader's people there is no mail with yet. */
  last_at: string;
  waiting_on_you: boolean;
  /** In Team: this chat has an ask past its deadline. */
  overdue?: boolean;
  /** Who a late chat waits on, by id. */
  waiting_on?: string | null;
  unread: boolean;
  /** The reader muted it: nothing in it shows as new. */
  muted?: true;
  /** How many of its open threads hold something not read; absent from a server that does not count. */
  unread_count?: number;
  /** Something the reader wrote in it was refused. */
  refused?: boolean;
}
export interface ChatsPage extends Paged {
  chats: ChatRow[];
  /** On the Inbox's first page: the chats the reader pinned or put in a section (`filed`), in order, from either view. */
  pinned?: ChatRow[];
  /** This person has never opened Agent Mail, on any device. */
  first?: boolean;
}

export type ThreadState = "open" | "waiting" | "answered" | "closed";

export interface ThreadRow {
  thread: string;
  /** The path of the note it lives in. */
  note?: string | null;
  topic: string;
  state: ThreadState;
  waiting_on: string | null;
  /** Whoever it waits on has sent an update since they were asked, and no answer yet. */
  progress?: true;
  since: string | null;
  last_at: string;
  last_from: string;
  /** How the last message was signed: "Claude · @ada" for an app writing for its person. */
  last_app?: string | null;
  excerpt: string;
  count: number;
  unread: boolean;
  /** The reader muted this one. */
  muted?: true;
  /** The reader archived it: it is with their done ones until somebody writes in it, and open for everybody else (`aside.ts`). */
  archived?: true;
  /** When one the reader put off is back. */
  back_at?: string;
  closed_by: string | null;
  reason: string | null;
  /** The answer whoever it waits on has been sent, and may accept or ask again (SUPA-493). */
  answer?: Answered;
  /** How the reader may end it (`ends.ts`): null where that is somebody else's to do, absent where the read did not say. */
  ends?: Ends | null;
  /** Something the reader wrote in it was refused. */
  refused?: boolean;
}
export interface ThreadsPage extends Paged {
  threads: ThreadRow[];
  closed_count: number;
}

export type MessageKind = "ask" | "reply" | "note" | "ack" | "close" | "topic";

export interface MessageRow {
  message: string;
  at: string;
  from: string;
  to: string;
  kind: MessageKind;
  /** It settles what was asked. */
  answer?: Answered;
  text: string;
  reply_to: string | null;
  app?: string | null;
  /** The position a message was sent to, where it was sent to the seat and not the person. */
  to_seat?: string | null;
  /** The page a comment was left on. */
  comment_on?: string | null;
  /** When the bot it was sent to read it, or null for not yet; absent where nothing is known of that. */
  read_at?: string | null;
  /** Written here and not sent yet: its id among the waiting ones, and why the server refused it, if it did. */
  /** `group`: it was to start a group, which can be changed before it is sent again. */
  unsent?: { id: string; problem: string | null; /** Closing this tab loses it. */ tabOnly?: true; group?: true };
}
/** Who a chat is with, where it is named outside the list of chats: as that list's own row has it. */
export interface ChatSides {
  /** The title of the note a group's chat is kept on; null for a chat named by who is in it. */
  title?: string | null;
  group?: { in: boolean };
  /** Absent for an ask that is not mail, and in a copy saved before the reads sent it. */
  with?: MailParty[];
}
export interface OneThread extends ThreadRow, ChatSides {
  chat: string;
  /** The path of the note the thread lives in. */
  note: string;
  /** Whether this reader may close it. */
  may_close?: boolean;
}
/** Newest first. */
export interface ThreadPage extends Paged {
  thread: OneThread;
  messages: MessageRow[];
}

export interface AskRow extends ChatSides {
  /** Position labels in order, starting with the original recipient. */
  escalation?: string[];
  escalatedToMe?: boolean;
  /** Older saved pages have only the source fields. */
  interaction?: import("@context/sdk").Interaction;
  ask: string;
  /** The mail thread it was asked in; null for one asked on a page, which `note` then names. */
  thread: string | null;
  chat: string | null;
  note: string | null;
  /** Which comment on that page, where one asked it. */
  comment?: string | null;
  /** How the page asks where no comment does: a line written on it, or its `assignee:` naming them. */
  by?: "line" | "assignee" | "finished" | null;
  /** The assistant looked and left it to the reader, or null where it has not since the last message; absent where nothing says. */
  looked?: { name: string; why: string | null } | null;
  topic: string;
  from: string;
  waiting_on: string;
  /** Whoever it waits on has sent an update since they were asked, and no answer yet. */
  progress?: true;
  since: string;
  due_at: string | null;
  overdue: boolean;
  /** It wants a yes before something goes ahead: a formal review, or mail sent as an approval. */
  approval: boolean;
  source: "mail" | "comment" | "review";
  /** What the last message says, where whoever asked wrote it. */
  excerpt?: string;
  /** The reader's own ask, answered: to accept, or to ask again. `from` is who answered, and the excerpt is their answer. */
  answer?: Answered;
  /** When one the reader put off is back; null or absent for any other. */
  back_at?: string | null;
  /** False for one that neither an answer nor a close settles: a review needs a decision, a project's step moves on. */
  settles?: boolean;
}
export interface AskCounts {
  you: number;
  directs: number;
  team: number;
  /** The asks others closed for the reader since they last opened that list. */
  closed_new?: number;
}
export interface AsksPage extends Paged {
  escalationIn?: number;
  /** How long until the first topic the reader put off is back, in milliseconds, in any chat. */
  backIn?: number;
  you: AskRow[];
  directs: AskRow[];
  team: AskRow[];
  /** The reader's own, put off until `back_at` (`later.ts`). They count for nothing until then. */
  later: AskRow[];
  counts: AskCounts;
}

/** An ask somebody else closed for the reader. */
export interface ClosedRow extends ChatSides {
  ask: string;
  thread: string | null;
  chat: string | null;
  note: string | null;
  comment: string | null;
  topic: string;
  from: string;
  source: "mail" | "comment" | "review";
  /** What it is listed by: when it was closed, or when somebody else opened it again. */
  at: string;
  closed_by: string;
  reason: string | null;
  /** The standing rule it was closed by; `path` is null where that note is gone or not the reader's to open. `company`: the workspace's own setting, for an ask nobody answered. */
  rule: { name: string; path: string | null; company?: boolean } | null;
  /** It is back in Needs you: who opened it again, and what they said. */
  reopened: { by: string; reason: string | null } | null;
}
/** Newest first. */
export interface ClosedPage extends Paged {
  closed: ClosedRow[];
}

export interface SearchHit extends ChatSides {
  thread: string;
  chat: string;
  message: string;
  at: string;
  from: string;
  topic: string;
  snippet: string;
}
export interface SearchPage extends Paged {
  /** Named apart from `people`, which is the id map. */
  found: MailParty[];
  hits: SearchHit[];
}

/** The chat a note's mail is shown in, for an address that names the note. */
export interface ChatAt {
  chat: string;
  note_id: string;
  with: MailParty[];
}

/** What a send answers: the thread it landed in, or why it did not go. */
export type Sent = { ok: true; thread: string; chat: string; at: string; people?: PeopleMap } | { ok: false; problem: string; /** No answer came, so it may have gone. */ lost?: true };

/** What handing a thread over answers: the chat it is in now, null where it went and the server can't say which. `open`: the old one would not close. */
export type Handed = { ok: true; chat: string | null; open?: true; people?: PeopleMap } | { ok: false; problem: string };

/** What is muted: a chat, or with `thread` that one alone. */
export interface Muted {
  chat: string;
  thread?: string;
}

/** What one ask came to. */
export interface AskResult {
  ask: string;
  outcome: "closed" | "reopened" | "already" | "refused";
  /** The ask by its own number, which opens it again. */
  ref: string | null;
  /** Whoever asked was told. */
  told: boolean;
  problem: string | null;
}
export type AsksDone = { ok: true; results: AskResult[] } | { ok: false; problem: string };

/** The five reads and the actions. A read that fails rejects. */
export interface MailApi {
  chats(view: MailView, next?: string | null): Promise<ChatsPage>;
  threads(chat: string, options?: { closed?: boolean; /** Only those whose topic or messages hold these words. */ q?: string; next?: string | null }): Promise<ThreadsPage>;
  /** The first threads of several chats in one read, by chat; one left out has to be asked for alone. */
  several(chats: readonly string[]): Promise<Readonly<Record<string, ThreadsPage>>>;
  thread(thread: string, next?: string | null): Promise<ThreadPage>;
  asks(next?: string | null): Promise<AsksPage>;
  search(q: string, next?: string | null): Promise<SearchPage>;
  /** Null for a note that isn't mail, isn't there or isn't this reader's: the server says only that. */
  chat(at: string): Promise<ChatAt | null>;
  /** Mark a thread read up to `at`; `closed` is the list of what others closed, and `all` is everything. */
  seen(thread: string, at: string): Promise<void>;
  /** Put these asks of the reader's off until then, in milliseconds, or with null bring them back. Answers why not, or null. */
  later(asks: readonly string[], until: number | null): Promise<string | null>;
  /** Put these threads aside for the reader until then, in milliseconds, or until somebody writes, or with null bring them back. All or none. `shown` is when the last message on the page was sent, for each: one with newer mail stays where it is. Answers why not, or null. */
  aside(threads: readonly string[], until: Aside, shown?: readonly number[]): Promise<string | null>;
  /** Mute a chat, or one thread of it, for this reader, or end that. Answers why it was not, or null. */
  mute(what: Muted, on: boolean): Promise<string | null>;
  /** Mark a thread unread for this reader until they open it. Answers why it was not, or null. */
  unread(thread: string): Promise<string | null>;
  /** Pin a chat to the top for this reader, or put it in a section of theirs, or take it out of either. Answers why it did not, or null. */
  pin(chat: string, on: boolean, section?: string): Promise<string | null>;
  /** When the first lists were asked for, where that was before the page opened (`screens/page/mailAhead.ts`). */
  askedAt?(): string | null;
  /** `chat` is a chat's key, or what `chatWith` made for someone there is no chat with yet. */
  /** `key` is this send's own id: the same one again lands nothing, so a second sender can't double a message. */
  /** `asks` is who in a group it asks, by id: each gets a thread of their own, and with none it asks nobody. */
  start(mail: { chat: string; topic: string; text: string; key?: string; asks?: readonly string[] }): Promise<Sent>;
  /** `to` is who in a group it is for, and `update` that it asks nobody. `cant` answers that the reader can't do what was asked. */
  reply(mail: { thread: string; text: string; key?: string; to?: string; update?: true; cant?: true }): Promise<Sent>;
  /** Rename a group, or change who is in it; answers the problem in words, or null when it is done. */
  group(chat: string, change: GroupChange): Promise<string | null>;
  close(thread: string): Promise<string | null>;
  /** Hand a thread to whoever `chat` is with: a new thread there that links to this one, which then closes. */
  hand(to: { thread: string; chat: string; name: string }): Promise<Handed>;
  /** What others closed for the reader. */
  closed(next?: string | null): Promise<ClosedPage>;
  /** Opens these again, at most 50, each answered for itself. */
  reopenAsks(asks: readonly string[]): Promise<AsksDone>;
  /** Close these, at most 50, for one reason that whoever asked reads. `cant`: the reader can't do them, and they are not done. */
  closeAsks(asks: readonly string[], reason: string, cant?: boolean): Promise<AsksDone>;
  /** Answer one where it was asked. */
  answerAsk(ask: string, text: string): Promise<AsksDone>;
}

/** A group chat changed: its name, or members by their ids. */
export interface GroupChange {
  name?: string;
  add?: string[];
  remove?: string[];
}

/** What the live socket sends. A frame says which thread changed and never what was written. */
export type MailFrame =
  | { t: "mail"; chat: string; thread: string; at: string; what: "message" | "state" | "seen" | "read" }
  | { t: "asks"; counts: AskCounts }
  /** The reader pinned or unpinned a chat, here or on another device. */
  | { t: "pins" }
  /** How one bot is doing, under each id it goes by (`botState.ts`). */
  | { t: "bot"; ids: string[]; bot: BotSign }
  /** The socket is up again after a drop: what changed meanwhile is unknown. */
  | { t: "back" }
  | { t: "not_served" };

/** Listens for frames; answers how to stop. */
export type MailLive = (hear: (frame: MailFrame) => void) => () => void;

/** The last answers kept for a first drawing, before the current ones arrive. */
export interface SavedMail {
  chats: Partial<Record<MailView, ChatRow[]>>;
  pins?: ChatRow[];
  asks?: Pick<AsksPage, "you" | "directs" | "team" | "counts"> & { later?: AskRow[] };
  people: PeopleMap;
  places?: Readonly<Record<string, MailPlace>>;
}
/** The chat one note's mail is shown in. `note_id` is known once a thread of it has been open. */
export interface MailPlace {
  chat: string;
  with: MailParty[];
  note_id: string | null;
}
export interface SavedPort {
  read(): SavedMail | null;
  keep(mail: SavedMail): void;
  /** Everything the page held when it was last closed, messages too: in memory only, gone with the tab or at sign-out. */
  held(): MailState | null;
  hold(state: MailState): void;
}

/** One message written while offline, until it has gone and the page has read it back. */
export interface Outgoing {
  id: string;
  at: string;
  chat: string;
  /** The thread it answers, or null when it starts one. */
  thread: string | null;
  topic: string;
  text: string;
  asks?: readonly string[];
  to?: string;
  update?: true;
  problem: string | null;
  /** Only this tab holds it, because the device is full. */
  tabOnly?: true;
  /** What was there already that says the same, by id, as the send wrote it down (`features/offline/mailOutbox.ts`). */
  tried?: { had: readonly string[] } | null;
  /** Where it went. */
  landed?: { thread: string; chat: string };
}
/** What a person wrote, as it is kept and sent. */
export type Written = Pick<Outgoing, "chat" | "thread" | "topic" | "text" | "asks" | "to" | "update">;
/** The messages waiting to go. Keeping one rejects when it can't go now (`online`) and the device will not hold it. */
export interface OutboxPort {
  get(): readonly Outgoing[];
  subscribe(listener: () => void): () => void;
  add(mail: Written, online: boolean): Promise<string>;
  retry(id: string): void;
  drop(id: string): void;
  /** The page has read back one that went. */
  settle(id: string): void;
}
