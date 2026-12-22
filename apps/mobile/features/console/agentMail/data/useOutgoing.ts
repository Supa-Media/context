/** What a person writes: sent now, or kept and sent when the device is back online. */

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { MailPorts } from "../ports";
import { waitingId, waitingThread, withOutgoing } from "./outgoing";
import { NOT_SENT, type MailState, type MailStore } from "./store";
import type { Outgoing, Sent } from "./types";

const NONE: readonly Outgoing[] = [];
const none = () => NONE;
const never = () => () => {};

export interface Writing {
  /** What the store holds with what is waiting to go drawn into it. */
  state: MailState;
  start: (chat: string, topic: string, text: string) => Promise<Sent>;
  reply: (chat: string, thread: string, text: string) => Promise<Sent>;
  onUnsent: (id: string, what: "retry" | "drop") => void;
}

export function useOutgoing(ports: Pick<MailPorts, "outbox" | "offline" | "me" | "sides">, store: MailStore, held: MailState, open: string | null, onLanded: (landed: { thread: string; chat: string } | null) => void): Writing {
  const { outbox, offline, me, sides } = ports;
  const outgoing = useSyncExternalStore(outbox?.subscribe ?? never, outbox?.get ?? none, outbox?.get ?? none);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `sides` reads names the people map already holds.
  const state = useMemo(() => withOutgoing(held, outgoing, me, sides), [held, outgoing, me]);

  // One that went is read back before it stops being drawn, so it never blinks out.
  const landing = useRef(new Set<string>());
  useEffect(() => {
    for (const each of outgoing) {
      if (each.landed === undefined || landing.current.has(each.id)) continue;
      landing.current.add(each.id);
      void store.landed(each.landed).finally(() => outbox?.settle(each.id));
    }
  }, [outgoing, store, outbox]);

  // The thread on screen has its real place now, or was taken back.
  const id = open === null ? null : waitingId(open);
  const mail = id === null ? undefined : outgoing.find((each) => each.id === id);
  const known = useRef<string | null>(null);
  const landed = useRef(onLanded);
  landed.current = onLanded;
  useEffect(() => {
    if (id === null) return;
    if (mail?.landed !== undefined) landed.current(mail.landed);
    else if (mail !== undefined) known.current = id;
    else if (known.current === id) landed.current(null);
  }, [id, mail]);

  const later = async (mail: Pick<Outgoing, "chat" | "thread" | "topic" | "text">): Promise<Sent> => {
    try {
      const kept = await outbox!.add(mail);
      return { ok: true, thread: mail.thread ?? waitingThread(kept), chat: mail.chat, at: "" };
    } catch {
      return { ok: false, problem: NOT_SENT };
    }
  };
  return {
    state,
    start: (chat, topic, text) => (offline && outbox !== null ? later({ chat, thread: null, topic: topic.trim(), text: text.trim() }) : store.start(chat, topic, text)),
    // After one that has not gone yet in the same thread, this waits its turn.
    reply: (chat, thread, text) =>
      outbox !== null && (offline || outgoing.some((each) => each.thread === thread && each.problem === null && each.landed === undefined)) ? later({ chat, thread, topic: "", text: text.trim() }) : store.reply(thread, text),
    onUnsent: (which, what) => (what === "retry" ? outbox?.retry(which) : outbox?.drop(which)),
  };
}
