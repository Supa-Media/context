import { useSyncExternalStore } from "react";
import { currentAccount } from "../account";
import { deviceFirst } from "../deviceFirst";
import { currentEpoch } from "../epoch";
import type { KeyValueStore } from "../memory";
import { openStore } from "../store";
import { changeStore } from "./changeStore";
import type { Answer } from "./conflicts";
import type { PropertyChange } from "./propertyChanges";
import { answerFromSheet, observeChanges } from "./waitingLists";
export { firstChanges } from "./conflicts";

type WorkspaceId = string | null | undefined;
const empty: readonly PropertyChange[] = [];
const idle = { subscribe: () => () => {}, snapshot: () => empty, answer: async () => false };
const readers = new Map<string, ReturnType<typeof reader>>();
const senders = new Set<() => void>();
let sequence = 0;
export const nextId = () => `${Date.now()}-${++sequence}`;

export function onAnswer(send: () => void) {
  senders.add(send);
  return () => senders.delete(send);
}

// openStore creates a fresh wrapper each time. Lists and the sheet share a session.
let opened: { epoch: number; account: string | null; kv: KeyValueStore } | undefined;
export function storeForSession(epoch: number, account: string | null) {
  if (opened?.epoch !== epoch || opened.account !== account) {
    readers.clear();
    opened = { epoch, account, kv: openStore() };
  }
  return opened.kv;
}

function reader(workspace: string, kv: KeyValueStore) {
  const store = changeStore(kv, workspace);
  const account = currentAccount();
  const active = () => account === currentAccount() && store.maySend();
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;
  let snapshot = empty;
  let version = 0;
  function refresh() {
    const pass = ++version;
    if (!active()) return;
    void store.list().then(queue => {
      if (pass !== version || !active()) return;
      snapshot = queue.length ? queue : empty;
      for (const listener of listeners) listener();
    }).catch(() => {}); // Keep the last good snapshot until the next notification.
  }
  return {
    snapshot: () => active() ? snapshot : empty,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!stop) {
        stop = observeChanges(workspace, store, refresh);
        refresh();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        stop?.();
        stop = undefined;
        version++;
        snapshot = empty;
      };
    },
    async answer(change: PropertyChange, which: Answer) {
      const applied = await answerFromSheet(workspace, store, change, which, nextId, active);
      if (applied && active()) for (const send of senders) send();
      return applied;
    },
  };
}

function forWorkspace(id: WorkspaceId) {
  if (!id || !deviceFirst()) return idle;
  const kv = storeForSession(currentEpoch(), currentAccount());
  if (!readers.has(id)) readers.set(id, reader(id, kv));
  return readers.get(id)!;
}

export function useWaitingChanges(workspaceId: WorkspaceId) {
  const { subscribe, snapshot } = forWorkspace(workspaceId);
  return useSyncExternalStore(subscribe, snapshot, idle.snapshot);
}

export function useWaitingAnswer(workspaceId: WorkspaceId) {
  return forWorkspace(workspaceId).answer;
}
