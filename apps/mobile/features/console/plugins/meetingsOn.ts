import { useEffect, useState } from "react";
import { lastOpened, meetingsSession, sayMeetingsOff, sayOpened, useMeetingsOff, type SwitchedOff } from "../../meetings/switchedOff";
import { ownPersonalContext } from "../identity";
import type { ConsoleData } from "../types";
import { appInstalled } from "./contextPlugins";

const MEETINGS = "meetings";
/** A host that serves no switches at all (the marketing console, a part drawn alone) has none to read. */
type Here = Pick<ConsoleData, "contexts" | "selectedContextId" | "demo"> & Partial<Pick<ConsoleData, "contextPlugins">>;

/**
 * The open workspace's own switch: as just read, and where it is being read or can't be, as this device last heard, which
 * is on for one it never heard of. The pages outside the console go by the same, so no button leads to a page that is off.
 */
function onHere({ contextPlugins: view, selectedContextId: here }: Here, off: SwitchedOff["in"]): boolean {
  const known = view === undefined || (view.state === "ready" && view.settingsError === null);
  return known ? appInstalled(view, MEETINGS) : here === null || !off.has(here);
}

/**
 * Whether a new meeting can be recorded from here and Meetings' pages are offered: on, unless the open workspace has it
 * off, or the person's own does, which is where every meeting is filed (`../../meetings/destination.ts`).
 *
 * This is about what is offered. A meeting being recorded asks none of
 * it: `useMeetingsSetup` and the recording pill stand above the console, and its page and End stay
 * (`packages/meetings/presentation.js` `offMeans`).
 */
export function meetingsOnIn(data: Here, { in: off, own }: SwitchedOff): boolean {
  // Standing in their own, its switch as just read is the newer answer.
  return onHere(data, off) && (!own || data.demo || ownPersonalContext(data.contexts)?.id === data.selectedContextId);
}

/** `meetingsOnIn` for whoever draws a part of the console. Outside one, the workspace it last had open counts. */
export function useMeetingsOn(data: Here | null): boolean {
  const off = useMeetingsOff();
  return data === null ? !off.own && !off.in.has(lastOpened() ?? "") : meetingsOnIn(data, off);
}

/** The same for the console's layout, which also tells this device what each workspace's switches say. */
export function useMeetingsSwitch(data: Here): { on: boolean; read: boolean } {
  const off = useMeetingsOff();
  const { contextPlugins: view, selectedContextId: here, demo } = data;
  const [session] = useState(meetingsSession);
  // Settings that couldn't be read show every app on, which is nobody's choice.
  const own = ownPersonalContext(data.contexts)?.id === here ? "own" : "shared";
  const said = demo || here === null || view?.state !== "ready" || view.settingsError !== null ? undefined : appInstalled(view, MEETINGS) ? null : own;
  useEffect(() => {
    if (here !== null && said !== undefined && session === meetingsSession()) sayMeetingsOff(here, said);
  }, [here, said, session]);
  useEffect(() => {
    if (!demo && session === meetingsSession()) sayOpened(here);
  }, [demo, here, session]);
  return { on: meetingsOnIn(data, off), read: off.read };
}

/**
 * Off, in words: on here, it is off where this person's meetings are filed, and that switch is on their own workspace's
 * page.
 */
export function useMeetingsOffWords(data: Here): "Off" | "Off in your own workspace" {
  return onHere(data, useMeetingsOff().in) ? "Off in your own workspace" : "Off";
}
