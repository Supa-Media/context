/**
 * How many unread messages the rail's Mail button is told of: the new Agent Mail list's own count, `unread_count` on each
 * chat of the Inbox's first page (`apps/mcp/src/workspaceStore/mailRows/chats.js`), so the button and the page agree.
 * One answer per workspace, shared by every rail drawn.
 */

export interface UnreadMail {
  count: number;
  /** When it was last asked for, answered or not; 0 when what it knew was forgotten. */
  at: number;
  /** Goes up when what it knew is forgotten, so an answer asked for before that is dropped. */
  turn: number;
  asking: boolean;
  listeners: Set<() => void>;
}

/** How old an answer may be before it is asked for again. */
export const UNREAD_REFRESH_MS = 2 * 60_000;
/** How often a rail looks whether it is that old. */
export const UNREAD_TICK_MS = 30_000;
/** The wait before the first ask, which lets the console's own first reads go ahead, and the page's last "seen" land. */
export const UNREAD_FIRST_MS = 1_000;
/** The one ask, the same the page opens on. */
export const UNREAD_ASK = { ask: "chats", view: "inbox" } as const;

const kept = new Map<string, UnreadMail>();

export function unreadOf(workspaceId: string): UnreadMail {
  let entry = kept.get(workspaceId);
  if (entry === undefined) {
    entry = { count: 0, at: 0, turn: 0, asking: false, listeners: new Set() };
    kept.set(workspaceId, entry);
  }
  return entry;
}

/** The page is opening or has closed: what was unread then says nothing about now. */
export function forgetUnread(workspaceId: string): void {
  const entry = unreadOf(workspaceId);
  Object.assign(entry, { count: 0, at: 0, turn: entry.turn + 1, asking: false });
  for (const listener of [...entry.listeners]) listener();
}

/** Forgets every workspace's (tests, and signing out). */
export function forgetAllUnread(): void {
  for (const workspaceId of kept.keys()) forgetUnread(workspaceId);
}

/** The count in an answer, or null where it is not one. A person whose reading was never marked has nothing new yet. */
export function unreadIn(body: unknown): number | null {
  const { chats, first } = (body ?? {}) as { chats?: unknown; first?: unknown };
  if (!Array.isArray(chats)) return null;
  if (first === true) return 0;
  return chats.reduce<number>((sum, chat) => {
    const { unread, unread_count: count } = (chat ?? {}) as { unread?: unknown; unread_count?: unknown };
    if (unread !== true) return sum;
    return sum + (typeof count === "number" && Number.isInteger(count) && count > 0 ? count : 1);
  }, 0);
}

/** Ask, unless an answer is on its way or young enough. One that fails leaves what was known until the next time. */
export async function askUnread(workspaceId: string, ask: () => Promise<{ status: number; body: unknown } | null>, now: () => number = Date.now): Promise<void> {
  const entry = unreadOf(workspaceId);
  if (entry.asking || (entry.at !== 0 && now() - entry.at < UNREAD_REFRESH_MS)) return;
  const { turn } = entry;
  entry.asking = true;
  const answer = await ask().catch(() => null);
  if (entry.turn !== turn) return;
  entry.asking = false;
  entry.at = now();
  const count = answer?.status === 200 ? unreadIn(answer.body) : null;
  if (count === null || count === entry.count) return;
  entry.count = count;
  for (const listener of [...entry.listeners]) listener();
}
