/** A topic marked done, drawn before the server has answered: out of what waits and in with the done, or back. Pure. */

import { putBack, rowsOf, take } from "./askList";
import type { MailState } from "./held";
import type { ChatRow, ThreadRow, ThreadsPage } from "./types";

export const NOT_CLOSED = "That didn’t close. Try again in a moment.";
export const NOT_HANDED = "That wasn’t handed over. Try again in a moment.";
export const MAY_HAVE_HANDED = "No answer came back, so it may have been handed over. Look in their chat before you try again.";
/** Handed over, and the topic would not close. */
export const STILL_OPEN = (name: string) => `${name} has it now, but it’s still open here. Mark it done when you’re ready.`;
export const NOT_REOPENED = "That didn’t open again. Try again in a moment.";

const shutBy =
  (me: string) =>
  <T extends ThreadRow>(row: T): T => ({ ...row, state: "closed", waiting_on: null, closed_by: me, reason: null, unread: false });

export interface Leaving {
  /** What the page holds with it done. */
  now: Partial<MailState>;
  /** Its asks, which leave Needs you with it. */
  asks: string[];
  /** The chat has nothing left that waits on the reader. */
  quiet: boolean;
  /** Everything put back where it was, in what the page holds by then. */
  back(state: MailState): Partial<MailState>;
}

/** This topic of `chat` marked done by the reader. `chat` is undefined for one no list holds. */
export function leave(state: MailState, thread: string, chat: string | undefined, me: string): Leaving {
  const shut = shutBy(me);
  const list = chat === undefined ? undefined : state.threads[chat];
  const row = list?.open.rows?.find((each) => each.thread === thread);
  const held = state.mail[thread]?.thread ?? null;
  const asks = state.asks.sections === null ? [] : rowsOf(state.asks.sections).filter((each) => each.thread === thread && each.settles !== false).map((each) => each.ask);
  const { asks: left, taken } = take(state.asks, new Set(asks));
  const mineStill = left.sections === null || left.sections.you.some((each) => each.chat === chat) || list?.open.rows?.some((each) => each.thread !== thread && each.waiting_on === me && each.state !== "closed") === true;
  const wasMine = [...(state.chats.inbox.rows ?? []), ...(state.chats.team.rows ?? []), ...state.pins].some((each) => each.chat === chat && each.waiting_on_you);
  /** The chat's row, wherever it is listed, says whether it is the reader's turn. */
  const turn = ({ chats, pins }: MailState, mine: boolean): Partial<MailState> => {
    const as = (each: ChatRow): ChatRow => (each.chat === chat && each.waiting_on_you !== mine ? { ...each, waiting_on_you: mine } : each);
    return { chats: { inbox: { ...chats.inbox, rows: chats.inbox.rows?.map(as) ?? null }, team: { ...chats.team, rows: chats.team.rows?.map(as) ?? null } }, pins: pins.map(as) };
  };
  const quiet = wasMine && !mineStill;
  return {
    asks,
    quiet,
    now: {
      asks: left,
      ...(quiet ? turn(state, false) : {}),
      ...(row === undefined ? {} : {
        threads: {
          ...state.threads,
          [chat!]: {
            ...list!,
            closedCount: list!.closedCount + 1,
            open: { ...list!.open, rows: list!.open.rows!.filter((each) => each !== row) },
            closed: { ...list!.closed, rows: list!.closed.rows === null ? null : [shut(row), ...list!.closed.rows] },
          },
        },
      }),
      ...(held === null ? {} : { mail: { ...state.mail, [thread]: { ...state.mail[thread]!, thread: shut(held) } } }),
    },
    back: (later) => {
      const lists = chat === undefined ? undefined : later.threads[chat];
      const open = lists?.open.rows ?? null;
      const mail = later.mail[thread];
      return {
        asks: putBack(later.asks, taken),
        ...(quiet ? turn(later, true) : {}),
        ...(row === undefined || lists === undefined || open === null || open.some((each) => each.thread === thread) ? {} : {
          threads: {
            ...later.threads,
            [chat!]: {
              ...lists,
              closedCount: Math.max(0, lists.closedCount - 1),
              open: { ...lists.open, rows: [row, ...open] },
              closed: { ...lists.closed, rows: lists.closed.rows?.filter((each) => each.thread !== thread) ?? null },
            },
          },
        }),
        ...(held === null || mail === undefined ? {} : { mail: { ...later.mail, [thread]: { ...mail, thread: held } } }),
      };
    },
  };
}

/** A chat's open topics as read, without the ones being marked done: they are still in it until that lands. */
export function without(page: ThreadsPage, shutting: ReadonlyMap<string, string | null>): ThreadsPage {
  const threads = page.threads.filter((each) => !shutting.has(each.thread));
  return threads.length === page.threads.length ? page : { ...page, threads, closed_count: page.closed_count + page.threads.length - threads.length };
}

/** Chats as read, whose last ask of the reader's is on its way out: they wait on nobody already. */
export const quieted = (rows: readonly ChatRow[], shutting: ReadonlyMap<string, string | null>): ChatRow[] => {
  const quiet = new Set(shutting.values());
  return rows.map((row) => (quiet.has(row.chat) ? { ...row, waiting_on_you: false } : row));
};
