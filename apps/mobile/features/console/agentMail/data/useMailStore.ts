import { useEffect, useMemo, useSyncExternalStore } from "react";
import { MailStore, type MailState } from "./store";
import type { MailApi, MailLive, SavedPort } from "./types";

/** One store for as long as the page is open on one workspace. */
export function useMailStore(api: MailApi, live: MailLive | null, saved: SavedPort | null, me: string): { store: MailStore; state: MailState } {
  const store = useMemo(() => new MailStore(api, live, saved, me), [api, live, saved, me]);
  useEffect(() => store.open(), [store]);
  useEffect(() => {
    const page = typeof document === "undefined" ? null : document;
    if (page === null || typeof page.addEventListener !== "function") return;
    const look = () => store.away(page.visibilityState === "hidden");
    look();
    page.addEventListener("visibilitychange", look);
    return () => page.removeEventListener("visibilitychange", look);
  }, [store]);
  return { store, state: useSyncExternalStore(store.subscribe, store.get, store.get) };
}
