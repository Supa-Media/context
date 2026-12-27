/**
 * Mail written on Agent Mail while the device was offline (SUPA-290), kept until it can go.
 *
 * It is the person's own typing, so it is on the device as a draft is: never swept by age, counted before a sign-out,
 * and cleared by one. One record per message, so two tabs adding one each lose neither.
 *
 * The gateway takes no key to tell a message sent twice from two alike, so a send whose answer never came is not
 * simply made again. What the thread already held is written down before the send (`tried`), and the next pass looks
 * there first: if the message has appeared, it went.
 */

import { currentTypingEpoch } from "./epoch";
import { maySend } from "./filed";
import { keyFor, parseKey } from "./keys";
import type { KeyValueStore } from "./memory";
import { onlyInMemory, openMailStore } from "./mailStore";

export interface WaitingMail {
  id: string;
  /** When Send was pressed, by this device's clock. */
  at: string;
  chat: string;
  /** The thread it answers, or null when it starts one. */
  thread: string | null;
  topic: string;
  text: string;
  /** Who in a group a new thread asks, by id; none, and it asks nobody. */
  asks?: readonly string[];
  /** Who in a group a reply is for, or `update` where it asks nobody. */
  to?: string;
  update?: true;
  /** What a send of it would look like and was there before: message ids, or thread ids for a new thread. */
  tried: { at: number; had: string[] } | null;
  /** Why the server would not take it. It then waits for the person. */
  problem: string | null;
  /** Read, never stored: this tab alone holds it, because the device is full. Closing the tab loses it. */
  tabOnly?: true;
}
/** Where a message landed. */
export interface Landed {
  thread: string;
  chat: string;
}
export type SendAnswer = ({ ok: true } & Landed) | { ok: false; problem: string; /** No answer came, or none that settles it. */ lost?: true };

/** How a waiting message is looked for and sent, for one workspace and reader. */
export interface MailSender {
  /** What is there now that this message could have become. Rejects when it cannot be read. */
  find(mail: WaitingMail): Promise<(Landed & { id: string })[]>;
  send(mail: WaitingMail): Promise<SendAnswer>;
}

/**
 * A send with no answer may still be landing: look for it only after this long. Never sooner than the longest a send
 * is waited for (`MAIL_ACT_TIMEOUT_MS`): replies took up to 31 seconds to be saved on 2026-12-24, and one looked for at
 * 15 is not there yet, so it would be sent a second time. An answer that the server failed waits as long: the save it gave
 * up on may still land.
 */
export const SETTLE_MS = 60_000;
const LOCK = "context-mail-outbox";

const listeners = new Set<(sent?: { id: string } & Landed) => void>();
/** Hears every change this tab makes, and what each message became when it went. */
export function onMailOutbox(listener: (sent?: { id: string } & Landed) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const tell = (sent?: { id: string } & Landed) => [...listeners].forEach((listener) => listener(sent));

const pathOf = (me: string, id: string) => `${encodeURIComponent(me)}/${id}`;
const keyOf = (workspaceId: string, me: string, id: string) => keyFor("mail", workspaceId, pathOf(me, id));

function read(raw: string | null): WaitingMail | null {
  try {
    const mail = JSON.parse(raw ?? "null") as WaitingMail | null;
    const words = mail !== null && typeof mail === "object" && [mail.id, mail.at, mail.chat, mail.topic, mail.text].every((each) => typeof each === "string");
    return words && (mail.thread === null || typeof mail.thread === "string") ? mail : null;
  } catch {
    return null;
  }
}

/** Everything waiting, oldest first, by whose it is. */
async function boxes(store: KeyValueStore): Promise<{ workspaceId: string; me: string; mail: WaitingMail }[]> {
  const out: { workspaceId: string; me: string; mail: WaitingMail }[] = [];
  for (const key of await store.keys()) {
    const parsed = parseKey(key);
    if (parsed?.kind !== "mail") continue;
    const mail = read(await store.get(key));
    if (mail !== null) out.push({ workspaceId: parsed.workspaceId, me: decodeURIComponent(parsed.path.split("/")[0]!), mail });
  }
  return out.sort((a, b) => a.mail.at.localeCompare(b.mail.at));
}

export async function waitingMail(workspaceId: string, me: string, store = openMailStore()): Promise<WaitingMail[]> {
  return (await boxes(store)).filter((each) => each.workspaceId === workspaceId && each.me === me).map(({ mail }) => (onlyInMemory(keyOf(workspaceId, me, mail.id), store) ? { ...mail, tabOnly: true } : mail));
}
/** Whether anything is waiting to go, asked before the code that sends it is loaded. */
export async function anyMailWaiting(store = openMailStore()): Promise<boolean> {
  return (await store.keys()).some((key) => parseKey(key)?.kind === "mail");
}

/** Keep a message until it has gone. `online` says it can go now; one that can't rejects when the device would not hold it. */
export async function keepMail(workspaceId: string, me: string, mail: Pick<WaitingMail, "chat" | "thread" | "topic" | "text" | "asks" | "to" | "update">, store = openMailStore(), online = true): Promise<WaitingMail> {
  const at = new Date().toISOString();
  const kept: WaitingMail = { ...mail, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`, at, tried: null, problem: null };
  const key = keyOf(workspaceId, me, kept.id);
  await store.set(key, JSON.stringify(kept));
  if (!online && onlyInMemory(key, store)) {
    await store.remove(key);
    throw new Error("this device is full");
  }
  tell();
  return kept;
}
export async function dropMail(workspaceId: string, me: string, id: string, store = openMailStore()): Promise<void> {
  await store.remove(keyOf(workspaceId, me, id));
  tell();
}
/** Send one the server refused again, as it is. */
export async function retryMail(workspaceId: string, me: string, id: string, store = openMailStore()): Promise<void> {
  const key = keyOf(workspaceId, me, id);
  const mail = read(await store.get(key));
  if (mail === null) return;
  await store.set(key, JSON.stringify({ ...mail, tried: null, problem: null }));
  tell();
}

/** Held while a pass runs, for where the platform has no lock of its own. */
let passing = false;

/**
 * One sender at a time: two would each send the same message. Answers null when another has it. Tabs are kept apart by
 * the browser's lock. The phone app has no `navigator.locks` but can draw two consoles, each with a sender, in one
 * JavaScript runtime, so a flag keeps those apart (SUPA-490).
 */
async function alone<T>(work: () => Promise<T>): Promise<T | null> {
  const locks = (globalThis as { navigator?: { locks?: { request<R>(name: string, options: { ifAvailable: true }, run: (lock: unknown) => Promise<R>): Promise<R> } } }).navigator?.locks;
  if (locks !== undefined) return locks.request(LOCK, { ifAvailable: true }, async (lock) => (lock === null ? null : work()));
  if (passing) return null;
  passing = true;
  try {
    return await work();
  } finally {
    passing = false;
  }
}

/** Send what is waiting, in the order it was written. Answers whether some of it should be tried again later. */
export async function sendWaitingMail(senderFor: (workspaceId: string, me: string) => MailSender, options: { store?: KeyValueStore; online?: () => boolean; now?: () => number } = {}): Promise<boolean> {
  const { store = openMailStore(), online = () => true, now = Date.now } = options;
  const epoch = currentTypingEpoch();
  // Asked before each request: not signed out since, and the account this mail is filed under.
  const mine = () => epoch === currentTypingEpoch() && maySend(store);
  const later = await alone(async () => {
    let left = false;
    const senders = new Map<string, MailSender>();
    /** A thread one of whose messages has not gone: what was written after it waits too, so they arrive in order. */
    const held = new Set<string>();
    for (const { workspaceId, me, mail } of await boxes(store)) {
      if (!mine()) return false;
      if (mail.problem !== null) continue;
      const place = `${workspaceId} ${mail.thread ?? mail.id}`;
      if (!online() || held.has(place)) {
        left = true;
        continue;
      }
      const key = keyOf(workspaceId, me, mail.id);
      const whose = `${workspaceId} ${me}`;
      const sender = senders.get(whose) ?? senderFor(workspaceId, me);
      senders.set(whose, sender);
      const wait = () => {
        left = true;
        held.add(place);
      };
      const went = async (landed: Landed) => {
        await store.remove(key);
        tell({ id: mail.id, thread: landed.thread, chat: landed.chat });
      };
      try {
        if (mail.tried !== null && Math.abs(now() - mail.tried.at) < SETTLE_MS) {
          wait();
          continue;
        }
        if (!mine()) return false;
        const there = await sender.find(mail);
        const landed = mail.tried === null ? undefined : there.find((each) => !mail.tried!.had.includes(each.id));
        // Taken back, or cleared by a sign-out, while it was looked for.
        if ((await store.get(key)) === null) continue;
        if (landed !== undefined) {
          await went(landed);
          continue;
        }
        const tried = { at: now(), had: mail.tried?.had ?? there.map((each) => each.id) };
        const wasHere = onlyInMemory(key, store);
        await store.set(key, JSON.stringify({ ...mail, tried }));
        // The device filled up, or has room again: the page says whether this tab must stay open.
        if (onlyInMemory(key, store) !== wasHere) tell();
        if (epoch !== currentTypingEpoch()) {
          await store.remove(key);
          return false;
        }
        if (!maySend(store)) {
          await store.set(key, JSON.stringify(mail));
          return false;
        }
        const answer = await sender.send(mail);
        if (answer.ok) await went(answer);
        else if (answer.lost === true) wait();
        else if (mine()) {
          await store.set(key, JSON.stringify({ ...mail, tried: null, problem: answer.problem }));
          tell();
        }
      } catch {
        wait();
      }
    }
    return left;
  });
  return later ?? true;
}
