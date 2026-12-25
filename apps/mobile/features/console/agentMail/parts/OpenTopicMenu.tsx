/** The open topic's •••, over the page's own store. */

import { STILL_OPEN } from "../data/closing";
import { waitingId } from "../data/outgoing";
import { shownName } from "../data/names";
import { quietActs } from "../data/quiet";
import type { MailStore } from "../data/store";
import type { AskRow, MailParty } from "../data/types";
import type { MailPorts } from "../ports";
import { TopicMenu } from "./TopicMenu";
import type { AskActs } from "./useAskActs";

export function OpenTopicMenu({ ports, store, acts, turns, open, yours, onGone }: {
  ports: Pick<MailPorts, "api" | "me" | "chatWith" | "offline">;
  store: MailStore;
  acts: AskActs;
  turns: ReadonlyMap<string, AskRow>;
  open: { thread: string; chat: string; parties: readonly MailParty[] };
  yours: ReadonlySet<string>;
  /** Back to the list: a topic left open would be read again at once. */
  onGone: () => void;
}) {
  const { thread, chat } = open;
  const state = store.get();
  const ask = turns.get(thread) ?? state.asks.sections?.later.find((each) => each.thread === thread) ?? null;
  const row = state.threads[chat]?.open.rows?.some((each) => each.thread === thread) === true;
  return (
    <TopicMenu
      topic={state.mail[thread]?.thread?.topic ?? "this topic"}
      api={ports.api}
      me={ports.me}
      inIt={open.parties}
      yours={yours}
      later={ask === null ? null : { back: ask.back_at ?? null, now: acts.now, onPut: (until) => acts.later([ask], until, chat) }}
      onHand={ports.offline || waitingId(thread) !== null ? null : async (to) => {
        const said = await store.hand(thread, ports.chatWith(to.id), shownName(to).slice(0, 80));
        return !said.ok ? { problem: said.problem } : said.open === true ? { kept: STILL_OPEN(shownName(to)) } : null;
      }}
      onLate={(words) => acts.tell(`“${state.mail[thread]?.thread?.topic ?? "This topic"}”: ${words}`)}
      muted={state.mail[thread]?.thread?.muted === true}
      onMute={waitingId(thread) !== null ? null : () => void quietActs(ports.api, store).mute({ chat, thread }, state.mail[thread]?.thread?.muted !== true).then((problem) => problem !== null && acts.tell(problem))}
      onUnread={!row ? null : () => (void store.unread(chat, thread), onGone())}
    />
  );
}
