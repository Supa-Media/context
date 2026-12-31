import { useSyncExternalStore } from "react";
import { meetingsApp } from "../meetingsApp";

type State = typeof meetingsApp.state;

/** One answer of Meetings', for Context's part of its pages: drawn again only when that answer changes. */
export function useMeetingsAnswer<T>(read: (state: State) => T): T {
  const answer = () => read(meetingsApp.state);
  return useSyncExternalStore(meetingsApp.state.subscribe, answer, answer);
}
