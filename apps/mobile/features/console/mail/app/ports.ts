/**
 * What the page is handed by whoever mounts it: its mail, and the parts of the console it opens in place. The page
 * itself reaches nothing, so the same screens are drawn over the live workspace and over the made-up mail.
 */

import type { ComponentType, ReactNode } from "react";
import type { BotRunRowsProps } from "../../files/folderPage/bots/BotRunRows";
import type { Helper } from "../../files/folderPage/bots/botHelpers";
import type { RunNow } from "../../files/folderPage/bots/runSetup";
import type { StatusTone } from "../../../design/components/StatusWords";
import type { SpeechPort } from "../../../voice/phone/speech";
import type { FilesPort } from "./data/attachments";
import type { MailApi, MailLive, MailParty, OutboxPort, PeopleMap, SavedPort } from "./data/types";
import type { PageReturn } from "../../pageReturnMemory";
import type { AddressPort } from "./data/useMailAddress";
import type { PromptsPort } from "./data/prompts";
import type { NoteLinks } from "./data/noteLinks";
import type { OwedAsk } from "../page/useOwed";
import type { TexTile } from "./parts/MailList";
import type { PageLink } from "./parts/MailWords";

/** What an open page tells the bar above it. */
export interface PageHead {
  title?: string;
  /** Starts a comment on the words selected; false when none are. Absent where the reader may not comment. */
  comment?: () => boolean;
  /** There is no page to show, so none to open whole. */
  missing?: boolean;
}
export type PageBody = ComponentType<{ page: PageLink; onHead: (head: PageHead) => void; /** A link in it to another page, or to a chat. */ onOpen: (page: PageLink) => void }>;

/** `onOpen`: a note Tex links to. */
export interface TexBodyProps {
  active: boolean;
  onOpen: (href: string) => void;
}

export interface BotFile {
  label: "Agent file" | "Memory";
  /** Null where there is none yet. */
  path: string | null;
}

/** One bot's settings, as the panel draws them. */
export interface BotView {
  /** `first`: said before what its chat says it is doing (which computer it is on, or waits for). */
  status: { tone: StatusTone; words: string; more?: string; first?: true } | null;
  /** What is wrong and its fix, in place of the status, where the panel can fix it. */
  trouble?: ReactNode;
  /** Its mail waits until it is resumed. */
  paused: boolean;
  /** The positions its notes say it holds, for a chat that names none. */
  seat?: string;
  /** Each answers why it did not work, or null. Absent where the reader may not. */
  onWake?: () => Promise<string | null>;
  /** Opens the reader's chat with it in this panel's place (the Bots page's side panel). Agent Mail has it beside. */
  onChat?: () => void;
  onPause?: () => Promise<string | null>;
  /** The sessions it started for deep work, each with a thread of its own. */
  helpers?: readonly Helper[];
  /** What a bot on Tex's system is working on, with its own heading (`bots/TexBotView.tsx`). */
  work?: (preview: boolean) => ReactNode;
  /** Only when the current engine reports metered usage. */
  spend?: ReactNode;
  /** How that bot runs, in place of Settings and Limits. */
  settings?: ReactNode;
  /** The position's files, then the bot's own. */
  files: { of: string; what: "the position" | "the bot"; rows: BotFile[] }[];
  /** How it runs, in the Bots page's own rows; absent for a bot that runs outside Context. */
  run?: { rows: Omit<BotRunRowsProps, "only">; now: RunNow; editable: boolean; onLimit: (dollars: number) => Promise<string | null>; /** Raises today's limit. */ onRaise?: () => Promise<string | null> };
  /** How it is reached, where it works, its mail and its backup, last under More settings (`bots/BotMore.tsx`). */
  more?: ReactNode;
  /** Opens More settings each time it changes to another number. */
  askMore?: number;
  /** The path of its own page. */
  page?: string;
  /** Plain facts, for a bot that runs elsewhere. */
  facts: { label: string; value: string }[];
  hint?: string;
}

export interface MailPorts {
  /** The reader, as the reads name them. */
  me: string;
  api: MailApi;
  live: MailLive | null;
  saved: SavedPort | null;
  /** Where this page remembers its drafts, place and scroll across visits while it is closed (`pageReturnMemory.ts`). */
  pageReturn?: PageReturn | null;
  /** What is written offline, or null where it cannot be kept. */
  outbox: OutboxPort | null;
  /** Where the files a message carries are kept, or absent where this page can keep none. */
  files?: FilesPort | null;
  /** How the phone app turns speech into words, or absent where it can't, or a browser does its own. */
  speech?: SpeechPort | null;
  /** The key of the chat between the reader and someone. */
  chatWith: (id: string) => string;
  /** Who a chat is with: everyone in it but the reader. */
  sides: (chat: string, people: PeopleMap) => MailParty[];
  /** The page's own address, or undefined where it has none. */
  address?: AddressPort;
  Page: PageBody;
  /** Reads which links are notes, or absent where links open as any web page does. */
  links?: NoteLinks;
  /** Opens a page in the note's place, leaving mail. */
  openFull: (page: { path: string; href?: string }) => void;
  /** Where a bot is added, or absent where the reader may not. */
  addBot?: () => void;
  /** Where people are invited, or absent where the reader may not. */
  invite?: () => void;
  /** A hook: one bot's settings. Undefined while they are read, null where there are none to show. */
  useBot: (party: MailParty | null) => BotView | null | undefined;
  /** Tex's chat, or null where this workspace has none. */
  Tex: ComponentType<TexBodyProps> | null;
  tex: TexTile;
  /** What an AI may not do until the reader says yes, or null where this page cannot ask. */
  prompts: PromptsPort | null;
  /** The workspace's `project_authority` door (review read/vote and owed), or absent where it offers none. */
  authority?: OwedAsk | null;
  /** Whether the device is offline. */
  offline: boolean;
  now?: () => number;
}
