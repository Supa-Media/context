/**
 * What a person writes. It is on screen the moment it is sent, kept on the device until the server has it, and sent at
 * once or when the device is back online: nobody waits for the server to see their own words (SUPA-292).
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { now as clock } from "../../../../observability/timing/queue";
import { sendClock } from "../../../../observability/timing/sendClock";
import type { MailPorts } from "../ports";
import { beforeOf, waitingId, waitingThread, withOutgoing, type Before } from "./outgoing";
import { NOT_SENT, type MailState, type MailStore } from "./store";
import { OFFLINE_AND_FULL } from "./words";
import type { Outgoing, Sent, Written } from "./types";

const NONE: readonly Outgoing[] = [];
const none = () => NONE;
const never = () => () => {};

export interface Writing {
  /** What the store holds with what is waiting to go drawn into it. */
  state: MailState;
  /** `asks` and `how` say who in a group it is for (`asking.ts`); any other chat's is for whoever it is with. */
  start: (chat: string, topic: string, text: string, asks?: readonly string[]) => Promise<Sent>;
  reply: (chat: string, thread: string, text: string, how?: { to: string } | { update: true }) => Promise<Sent>;
  /** Whether something to this chat is on its way, so where it goes can't change under it. */
  going: (chat: string) => boolean;
  /** Sends what the server refused in one chat to another instead. Answers the last one's thread, or null when there was none. */
  readdress: (from: string, to: string) => Promise<string | null>;
  onUnsent: (id: string, what: "retry" | "drop") => void;
}

export function useOutgoing(ports: Pick<MailPorts, "outbox" | "offline" | "me" | "sides">, store: MailStore, held: MailState, open: string | null, onLanded: (landed: { thread: string; chat: string } | null) => void): Writing {
  const { outbox, offline, me, sides } = ports;
  const outgoing = useSyncExternalStore(outbox?.subscribe ?? never, outbox?.get ?? none, outbox?.get ?? none);
  // What was here as each was first drawn, so the server's copy is known when it comes and only one is drawn.
  const [before] = useState(() => new Map<string, Before>());
  const state = useMemo(() => {
    for (const id of before.keys()) if (!outgoing.some((each) => each.id === id)) before.delete(id);
    for (const each of outgoing) {
      const then = before.has(each.id) ? null : beforeOf(held, each);
      if (then !== null) before.set(each.id, then);
    }
    return withOutgoing(held, outgoing, me, sides, before);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sides` reads names the people map already holds.
  }, [held, outgoing, me]);

  // How long a message takes to show, and to be saved (docs/decisions/observability/app-timings.md).
  const [sends] = useState(sendClock);
  useEffect(() => sends.drew(outgoing), [sends, outgoing]);

  const landed = useRef(onLanded);
  landed.current = onLanded;
  const opened = useRef(open);
  opened.current = open;

  // One that went is read back before it stops being drawn, so it never blinks out.
  const landing = useRef(new Set<string>());
  useEffect(() => {
    for (const each of outgoing) {
      if (each.landed === undefined || landing.current.has(each.id)) continue;
      landing.current.add(each.id);
      // A reply to an archived thread starts a new one with its subject, and the page goes on in that.
      const moved = each.thread !== null && each.thread !== each.landed.thread ? { from: each.thread, to: each.landed } : null;
      void store.landed(each.landed).finally(() => {
        if (moved !== null && opened.current === moved.from) landed.current(moved.to);
        outbox?.settle(each.id);
      });
    }
  }, [outgoing, store, outbox]);

  // The thread on screen has its real place now, or was taken back.
  const id = open === null ? null : waitingId(open);
  const mail = id === null ? undefined : outgoing.find((each) => each.id === id);
  const known = useRef<string | null>(null);
  useEffect(() => {
    if (id === null) return;
    if (mail?.landed !== undefined) landed.current(mail.landed);
    else if (mail !== undefined) known.current = id;
    else if (known.current === id) landed.current(null);
  }, [id, mail]);

  const send = async (mail: Written): Promise<Sent> => {
    const now = () => (mail.thread === null ? store.start(mail.chat, mail.topic, mail.text, mail.asks) : store.reply(mail.thread, mail.text, mail));
    if (outbox === null) return now();
    const pressed = clock();
    try {
      const kept = await outbox.add(mail, !offline);
      sends.kept(kept, pressed, !offline);
      return { ok: true, thread: mail.thread ?? waitingThread(kept), chat: mail.chat, at: "" };
    } catch {
      // The device would not keep it, so it goes the way that waits, unless something before it in its thread has not gone.
      const behind = outbox.get().some((each) => each.thread === mail.thread && mail.thread !== null && each.problem === null && each.landed === undefined);
      return offline || behind ? { ok: false, problem: offline ? OFFLINE_AND_FULL : NOT_SENT } : now();
    }
  };
  return {
    state,
    start: (chat, topic, text, asks) => send({ chat, thread: null, topic: topic.trim(), text: text.trim(), ...(asks === undefined ? {} : { asks }) }),
    reply: (chat, thread, text, how) => send({ chat, thread, topic: "", text: text.trim(), ...how }),
    going: (chat) => outgoing.some((each) => each.chat === chat && each.problem === null && each.landed === undefined),
    readdress: async (from, to) => {
      let last: string | null = null;
      for (const each of outbox === null ? [] : outgoing.filter((mail) => mail.chat === from && mail.problem !== null)) {
        // Kept under the new one before the old one goes, so it is never on neither.
        last = await outbox!.add({ chat: to, thread: each.thread, topic: each.topic, text: each.text, asks: each.asks, to: each.to, update: each.update }, !offline);
        outbox!.drop(each.id);
      }
      return last === null ? null : waitingThread(last);
    },
    onUnsent: (which, what) => (what === "retry" ? outbox?.retry(which) : outbox?.drop(which)),
  };
}
