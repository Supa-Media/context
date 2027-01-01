/** The device's waiting mail (`features/offline/mailOutbox.ts`) as the page draws it. */

import { dropMail, keepMail, onMailOutbox, retryMail, waitingMail } from "../../../../offline/mailOutbox";
import type { Outgoing, OutboxPort } from "../data/types";

export function liveOutbox(workspaceId: string, me: string): OutboxPort {
  let rows: readonly Outgoing[] = [];
  /** Sent, and drawn until the page has read them back. */
  let landed: Outgoing[] = [];
  let turn = 0;
  let stop: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const load = async () => {
    const mine = (turn += 1);
    const waiting = await waitingMail(workspaceId, me).catch(() => null);
    if (waiting === null || mine !== turn) return;
    // Gone, and not by this tab's hand: another tab sent it, so its thread is read again.
    const here = new Set([...waiting, ...landed].map((each) => each.id));
    for (const each of rows) if (!here.has(each.id) && each.thread !== null) landed.push({ ...each, landed: { thread: each.thread, chat: each.chat } });
    const settled = new Set(landed.map((each) => each.id));
    rows = [...landed, ...waiting.filter((each) => !settled.has(each.id))].sort((a, b) => a.at.localeCompare(b.at));
    listeners.forEach((listener) => listener());
  };
  const listen = () => {
    const off = onMailOutbox((sent) => {
      const was = sent === undefined ? undefined : rows.find((each) => each.id === sent.id);
      if (sent !== undefined && was !== undefined) landed.push({ ...was, landed: { thread: sent.thread, chat: sent.chat } });
      void load();
    });
    // Another tab's changes.
    const other = () => void load();
    const page = (globalThis as { window?: Window }).window;
    page?.addEventListener?.("storage", other);
    void load();
    return () => {
      off();
      page?.removeEventListener?.("storage", other);
    };
  };
  return {
    get: () => rows,
    subscribe: (listener) => {
      listeners.add(listener);
      stop ??= listen();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stop?.();
        stop = null;
      };
    },
    add: async (mail, online) => (await keepMail(workspaceId, me, mail, undefined, online)).id,
    retry: (id) => void retryMail(workspaceId, me, id).catch(() => {}),
    drop: (id) => {
      rows = rows.filter((each) => each.id !== id);
      void dropMail(workspaceId, me, id);
    },
    settle: (id) => {
      landed = landed.filter((each) => each.id !== id);
      rows = rows.filter((each) => each.id !== id);
      listeners.forEach((listener) => listener());
    },
  };
}
