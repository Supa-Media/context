import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { Id } from "@context/convex/_generated/dataModel";
import { appInstalled } from "../console/plugins/contextPlugins";
import { useContextPlugins } from "../console/plugins/useContextPlugins";
import { sayMeetingsOff, useMeetingsOff } from "./switchedOff";

/**
 * Asks the person's own workspace again whether Meetings is on, while this device remembers it off: at the start and each
 * time the app comes back to the front. Off there, it is off everywhere (`../console/plugins/meetingsOn.ts`), and the
 * console reads only the workspace that is open, so somebody who turned it on again on another device and stays in a
 * shared workspace here would never get it back. Nobody else asks anything.
 *
 * Signed out, or turned on here meanwhile, it is no longer remembered off, and an answer still on its way is dropped with
 * the ask.
 *
 * True once an ask has been answered, or couldn't be: what this device remembers then stands.
 */
export function useOwnSwitchAgain(ownId: string | null | undefined): boolean {
  const off = useMeetingsOff();
  const id = off.own ? (ownId ?? null) : null;
  const [times, setTimes] = useState(0);
  const view = useContextPlugins({ workspaceId: id as Id<"workspaces"> | null, times });
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (id === null) return;
    const back = AppState.addEventListener("change", (now) => {
      if (now === "active") setTimes((n) => n + 1);
    });
    return () => back.remove();
  }, [id]);
  // One that couldn't be read says nothing: the next time the app is opened asks again.
  const said = view.state === "loading" ? null : view.state === "failed" || view.settingsError !== null ? "nothing" : appInstalled(view, "meetings") ? "on" : "off";
  useEffect(() => {
    if (id === null || said === null) return;
    if (said !== "nothing") sayMeetingsOff(id, said === "on" ? null : "own");
    setAsked(true);
  }, [id, said]);
  return asked;
}
