/** The open topic's •••, over the page's own store. */

import type { Aside } from "../data/aside";
import { STILL_OPEN } from "../data/closing";
import { endsOfOpen } from "../data/ends";
import { waitingId } from "../data/outgoing";
import { shownName } from "../data/names";
import { MUTED, quietActs, UNMUTED } from "../data/quiet";
import type { MailStore } from "../data/store";
import type { MailParty } from "../data/types";
import type { MailPorts } from "../ports";
import { TopicMenu } from "./TopicMenu";
import type { AskActs } from "./useAskActs";

export function OpenTopicMenu({ ports, store, acts, open, yours, from, onGone }: {
  ports: Pick<MailPorts, "api" | "me" | "chatWith" | "offline">;
  store: MailStore;
  acts: AskActs;
  open: { thread: string; chat: string; parties: readonly MailParty[] };
  yours: ReadonlySet<string>;
  /** The chat it was opened in, or null for Needs you: what archiving it goes back to. */
  from: string | null;
  /** Back to the list: a topic left open would be read again at once. */
  onGone: () => void;
}) {
  const { thread, chat } = open;
  const state = store.get();
  const held = state.mail[thread]?.thread ?? null;
  // Any open topic can be put aside, whoever it waits on: it changes for the reader alone.
  const to = held === null || held.state === "closed" || waitingId(thread) !== null ? undefined : store.asides.of(chat, thread);
  const put = (next: Aside) => acts.aside([thread], next, chat);
  const row = state.threads[chat]?.open.rows?.some((each) => each.thread === thread) === true;
  const muted = state.mail[thread]?.thread?.muted === true;
  const mute = (on: boolean, undo: boolean) =>
    void quietActs(ports.api, store).mute({ chat, thread }, on).then((problem) => (problem !== null ? acts.tell(problem) : acts.did(on ? MUTED : UNMUTED, chat, undo ? () => mute(!on, false) : undefined)));
  return (
    <TopicMenu
      topic={state.mail[thread]?.thread?.topic ?? "this topic"}
      api={ports.api}
      me={ports.me}
      inIt={open.parties}
      yours={yours}
      later={to === undefined || to === "reply" ? null : { back: to === null ? null : new Date(to).toISOString(), now: acts.now, onPut: put }}
      archived={to === "reply"}
      onArchive={to === undefined ? null : to === "reply" ? () => put(null) : () => (acts.aside([thread], "reply", chat, { from }), onGone())}
      onHand={ports.offline || endsOfOpen(state.mail[thread]?.thread ?? null) === null || waitingId(thread) !== null ? null : async (to) => {
        const said = await store.hand(thread, ports.chatWith(to.id), shownName(to).slice(0, 80));
        return !said.ok ? { problem: said.problem } : said.open === true ? { kept: STILL_OPEN(shownName(to)) } : null;
      }}
      onLate={(words) => acts.tell(`“${state.mail[thread]?.thread?.topic ?? "This topic"}”: ${words}`)}
      muted={muted}
      onMute={waitingId(thread) !== null ? null : () => mute(!muted, true)}
      onUnread={!row ? null : () => (void store.unread(chat, thread), onGone())}
    />
  );
}
