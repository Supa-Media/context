import type { ConsoleData } from "../types";
import type { HostingMove } from "./hostingMove";

const nothing = () => {};
const IDLE: HostingMove = { state: { kind: "idle" }, start: nothing, cancel: nothing, retry: nothing, close: nothing };

/** Until the move itself lands: nothing can be moved from here, so no screen offers it. */
export function useHostingMove(_data: ConsoleData): HostingMove {
  return IDLE;
}
