import type { ConsoleData } from "../console/types";

/** Only the phone apps are shared into, so a browser doesn't load how a share is kept. */
export function ShareHost(_: { data: ConsoleData }): null {
  return null;
}
