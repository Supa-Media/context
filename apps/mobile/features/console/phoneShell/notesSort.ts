import { useSyncExternalStore } from "react";
import { openStore } from "../../offline/store";

/** How the phone's Notes is put in order, from its three-dot menu: by day, as it opens, or by name. */
export type NotesSort = "edited" | "name";

const KEY = "context.phone-notes-sort.v1";
let sort: NotesSort = "edited";
let asked = false;
const listeners = new Set<() => void>();
const say = (next: NotesSort) => {
  sort = next;
  for (const listener of listeners) listener();
};

/** Kept on this phone, not on the account: it is how one list is read here. */
export function setNotesSort(next: NotesSort): void {
  asked = true;
  say(next);
  void openStore().set(KEY, next).catch(() => {});
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    void openStore()
      .get(KEY)
      .then((kept) => kept === "name" && say("name"));
  }
  return () => void listeners.delete(listener);
}

export function useNotesSort(): NotesSort {
  return useSyncExternalStore(subscribe, () => sort, () => sort);
}
