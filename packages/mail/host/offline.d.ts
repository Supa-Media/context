/** The reader's saved lists and the messages waiting to go from this device. */
import type { FolderListSource } from "./notes";

export type CacheScope = "private" | "team";
export function useReachability(): "online" | "offline" | "unknown";
export function useFolderLists(workspaceId: string | undefined, role: string | undefined): FolderListSource | undefined;

/** Only the lists survive a reload. The open page stays in memory. */
export function savedMailCopy<Lists, Page>(workspaceId: string, scope: CacheScope, me: string): {
  read(): Lists | null;
  keep(lists: Lists): void;
  held(): Page | null;
  hold(page: Page): void;
};

interface Written {
  chat: string;
  /** Null starts a thread. */
  thread: string | null;
  topic: string;
  text: string;
  asks?: readonly string[];
  to?: string;
  update?: true;
}

interface WaitingMail extends Written {
  id: string;
  at: string;
  /** Before sending, record the time and existing matches so a lost answer need not mean a second send. */
  tried: { at: number; had: string[] } | null;
  problem: string | null;
  /** Reported on read when only this tab holds the message. Never written to the device. */
  tabOnly?: true;
}

type Landed = { thread: string; chat: string };
type Found = Landed & { id: string };
export interface MailSender {
  find(mail: WaitingMail): Promise<Found[]>;
  send(mail: WaitingMail): Promise<({ ok: true } & Landed) | { ok: false; problem: string; lost?: true }>;
}

export function waitingMail(workspaceId: string, me: string): Promise<WaitingMail[]>;
export function keepMail(workspaceId: string, me: string, mail: Written, store: undefined, online: boolean): Promise<WaitingMail>;
export function onMailOutbox(listener: (sent?: Found) => void): () => void;
export function retryMail(workspaceId: string, me: string, id: string): Promise<void>;
export function dropMail(workspaceId: string, me: string, id: string): Promise<void>;
