import { useEffect, useMemo, useSyncExternalStore } from "react";
import { MailStore, type MailState } from "./store";
import type { MailApi, MailLive, SavedPort } from "./types";

/** One store for as long as the page is open on one workspace. */
export function useMailStore(api: MailApi, live: MailLive | null, saved: SavedPort | null, me: string): { store: MailStore; state: MailState } {
  const store = useMemo(() => new MailStore(api, live, saved, me), [api, live, saved, me]);
  useEffect(() => store.open(), [store]);
  return { store, state: useSyncExternalStore(store.subscribe, store.get, store.get) };
}
