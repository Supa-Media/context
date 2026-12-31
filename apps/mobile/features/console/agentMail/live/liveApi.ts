/** Agent Mail's reads and actions at the gateway: `POST /files/mail` with the console grant (SUPA-292, `api.md`). */

import { interactionRequest as interactions } from "@context/sdk/interactions";
import { mailArchive, mailBringBack, mailLater } from "@context/sdk/operations";
import type { MailApi } from "../data/types";
import { NOT_MOVED, NOT_PINNED, NOT_UNPINNED } from "../data/pins";
import { MAY_HAVE_HANDED, NOT_HANDED } from "../data/closing";
import { NOT_CHANGED, NOT_CLOSED, NOT_REOPENED, NOT_SENT } from "../data/store";
import { NOT_ASIDE } from "../data/aside";
import { NOT_BACK, NOT_LATER } from "../data/later";
import { NOT_MUTED, NOT_UNMUTED } from "../data/quiet";
import { NOT_UNREAD } from "../data/unread";
import { MAY_HAVE_SENT } from "../data/words";
import { newWith, NotMail, startOf, Wire } from "./wire";

/** One ask of the gateway: its status and body, or null where no answer came. */
export type AskMail = (body: Record<string, unknown>) => Promise<{ status: number; body: unknown } | null>;

const NOBODY = { next: null, people: {} };

/** An answer that says nothing about the message: none at all, a grant to renew, too many at once, or a server in trouble. */
export const unsettled = (status: number | undefined): boolean => status === undefined || status === 200 || status === 401 || status === 429 || status >= 500;

/** How long a read waits before each further try: a deploy restarts the mail store, which is back in seconds. */
const READ_AGAIN_MS = [1_000, 2_000];
const noAnswer = (status: number | undefined): boolean => status === undefined || status >= 500;
/** Whether an act may have happened all the same: no answer, or a server that failed part way through it. */
const unknown = (answer: { status: number } | null): boolean => noAnswer(answer?.status);

/**
 * How long a read goes unanswered before it is asked a second time beside the first, whichever answers winning. One
 * request can stall while the next is answered in a tenth of a second, and it then held the page until it timed out at
 * eight. Once only, and late, so a busy server is not asked much more than it was.
 */
export const STALLED_MS = 3_000;
type Answered = Awaited<ReturnType<AskMail>>;
function unstalled(ask: () => Promise<Answered>): Promise<Answered> {
  return new Promise((resolve) => {
    let waiting = 0;
    const once = () => {
      waiting += 1;
      const heard = (answer: Answered) => {
        waiting -= 1;
        // One that failed leaves the other its chance.
        if (!noAnswer(answer?.status) || waiting === 0) finish(answer);
      };
      void ask().then(heard, () => heard(null));
    };
    const again = setTimeout(once, STALLED_MS);
    const finish = (answer: Answered) => {
      clearTimeout(again);
      resolve(answer);
    };
    once();
  });
}

export function liveApi(ask: AskMail, wire: Wire): MailApi {
  const read = async (body: Record<string, unknown>, next: string | null | undefined): Promise<unknown> => {
    const asked = next == null ? body : { ...body, next };
    let answer = await unstalled(() => ask(asked));
    // Reading twice changes nothing, so a lost answer or two is not shown as "didn't load". A send is never repeated here.
    for (const wait of READ_AGAIN_MS) {
      if (!noAnswer(answer?.status)) break;
      await new Promise((done) => setTimeout(done, wait));
      answer = await unstalled(() => ask(asked));
    }
    if (answer?.status !== 200) throw new NotMail(`mail read ${answer?.status ?? "unanswered"}`, answer?.status);
    return answer.body;
  };
  /** An action's answer. Only a 200 says it happened; a refusal says why where it can. */
  const act = async (body: Record<string, unknown>, otherwise: string, unheard: string | null = null, heard: (body: unknown) => void = () => {}) => {
    const answer = await ask(body);
    heard(answer?.body);
    const said = wire.sent(answer?.body ?? null, otherwise);
    if (answer?.status === 200 && said.ok) return said;
    const problem = unheard !== null && unknown(answer) ? unheard : said.ok ? otherwise : said.problem;
    if (!unsettled(answer?.status)) return { ok: false as const, problem };
    return { ok: false as const, problem, lost: true as const };
  };
  /** The same, for asks settled from the list. */
  const settle = async (body: Record<string, unknown>, otherwise: string, unheard: string | null = null) => {
    const answer = await ask(body);
    if (unheard !== null && unknown(answer)) return { ok: false as const, problem: unheard };
    const said = wire.settled(answer?.body ?? null, otherwise);
    return answer?.status !== 200 && said.ok ? { ok: false as const, problem: otherwise } : said;
  };
  return {
    chats: async (view, next) => wire.chats(await read({ ask: "chats", view }, next)),
    threads: async (chat, { closed = false, q, next } = {}) =>
      newWith(chat) !== null ? { ...NOBODY, threads: [], closed_count: 0 } : wire.threads(await read({ ask: "threads", chat, ...(closed ? { closed: true } : {}), ...(q === undefined ? {} : { q }) }, next)),
    several: async (chats) => {
      try {
        return wire.several(await read({ ask: "threads", chats }, null));
      } catch (error) {
        // A gateway from before this read refuses it: each chat is then asked for alone.
        if (error instanceof NotMail && error.status === 400) return {};
        throw error;
      }
    },
    thread: async (thread, next) => wire.one(await read(interactions.history(thread), next)),
    asks: async (next) => wire.asks(await read(interactions.pending(), next)),
    search: async (q, next) => wire.search(await read({ ask: "search", q: q.trim() }, next)),
    chat: async (at) => {
      try {
        return wire.chatAt(await read({ ask: "chat", at }, null));
      } catch (error) {
        if (error instanceof NotMail && error.status === 404) return null;
        throw error;
      }
    },
    seen: async (thread, at) => void (await ask({ seen: thread, at: Date.parse(at) })),
    unread: async (thread) => {
      const answer = await ask({ seen: thread, unread: true });
      return answer?.status === 200 && (answer.body as { ok?: unknown } | null)?.ok === true ? null : NOT_UNREAD;
    },
    mute: async ({ chat, thread }, on) => {
      const answer = await ask({ mute: { ...(thread === undefined ? { chat: newWith(chat) ?? chat } : { thread }), on } });
      const said = answer?.body as { ok?: unknown; problem?: unknown } | null | undefined;
      if (answer?.status === 200 && said?.ok === true) return null;
      return typeof said?.problem === "string" && said.problem !== "" ? said.problem : on ? NOT_MUTED : NOT_UNMUTED;
    },
    later: async (asks, until) => {
      const otherwise = until === null ? NOT_BACK : NOT_LATER;
      const answer = await ask({ later: { asks, until } });
      const said = answer?.body as { ok?: unknown; problem?: unknown } | null | undefined;
      if (answer?.status === 200 && said?.ok === true) return null;
      return typeof said?.problem === "string" && said.problem !== "" ? said.problem : otherwise;
    },
    aside: async (threads, until, shown) => {
      const answer = await (until === "reply" ? mailArchive.call(ask, { threads, shown }) : until === null ? mailBringBack.call(ask, { threads }) : mailLater.call(ask, { threads, until, shown }));
      const said = answer?.body as { ok?: unknown; problem?: unknown } | null | undefined;
      if (answer?.status === 200 && said?.ok === true) return null;
      return typeof said?.problem === "string" && said.problem !== "" ? said.problem : NOT_ASIDE;
    },
    start: ({ chat, topic, text, key, asks }) => act(interactions.ask({ ...startOf(chat), topic, text, key, asks }), NOT_SENT, MAY_HAVE_SENT),
    group: async (chat, change) => {
      const answer = await ask({ group: { chat, ...change } });
      const said = answer?.body as { ok?: unknown; problem?: unknown } | null | undefined;
      return answer?.status === 200 && said?.ok === true ? null : typeof said?.problem === "string" ? said.problem : NOT_CHANGED;
    },
    pin: async (chat, on, section) => {
      const otherwise = section !== undefined ? NOT_MOVED : on ? NOT_PINNED : NOT_UNPINNED;
      // One with no mail yet is named by who it is with.
      const answer = await ask({ pin: { chat: newWith(chat) ?? chat, on, ...(section === undefined ? {} : { section }) } });
      const said = answer?.body as { ok?: unknown; problem?: unknown } | null | undefined;
      if (answer?.status === 200 && said?.ok === true) return null;
      return typeof said?.problem === "string" && said.problem !== "" ? said.problem : otherwise;
    },
    reply: ({ thread, text, key, to, update, cant }) => act((update ? interactions.update : interactions.answer)({ thread, text, key, to, update, cant }), NOT_SENT, MAY_HAVE_SENT),
    close: async (thread) => {
      const said = await act(interactions.close(thread), NOT_CLOSED);
      return said.ok ? null : said.problem;
    },
    hand: async ({ thread, chat, name }) => {
      let body: { ok?: unknown; open?: unknown } | null = null;
      const said = await act({ hand: { thread, ...startOf(chat), name } }, NOT_HANDED, MAY_HAVE_HANDED, (heard) => void (body = heard as typeof body));
      const { ok, open } = (body as { ok?: unknown; open?: unknown } | null) ?? {};
      // It went wherever the server says so, even where it can't say which chat it is in.
      if (!said.ok && ok !== true) return { ok: false, problem: said.problem };
      return { ok: true, chat: said.ok ? said.chat : null, ...(said.ok ? { people: said.people } : {}), ...(open === true ? { open: true } : {}) };
    },
    closed: async (next) => wire.closed(await read({ ask: "closed" }, next)),
    reopenAsks: (asks) => settle({ reopen: asks }, NOT_REOPENED),
    closeAsks: (asks, reason, cant = false) => settle(interactions.settle(asks, reason, cant), NOT_CLOSED),
    answerAsk: (one, text) => settle(interactions.answer({ ask: one, text }), NOT_SENT, MAY_HAVE_SENT),
  };
}
