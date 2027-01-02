import { useEffect, useMemo, useRef } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectAccess } from "./useObjectAccess";

/**
 * One of the signed-in person's own small choices (Light or Dark, the Feedback switches, spelling, the last What's new
 * read), from their own object over the access socket (`apps/mcp/src/workspaceStore/personChoices.js`).
 *
 * The control plane held these. A choice the object has never heard of is read there once and carried over; from then
 * on nothing about it asks the control plane. Until the object answers, a choice is simply not known yet
 * (`undefined`), and the device's own copy stands: nothing falls back to the old place, which would bring back a choice
 * the person has changed since.
 */
export type ChoiceName = "appearance" | "telemetry" | "spelling" | "devlog";

/** The old place's answer to `name`, and that answer as the object keeps it (`null`: the person never chose). */
const OLD = {
  appearance: { query: api.functions.appearance.myAppearance, kept: (value: unknown) => value },
  telemetry: { query: api.functions.telemetry.myTelemetryPreferences, kept: (value: unknown) => value },
  spelling: { query: api.functions.spelling.mySpelling, kept: (value: unknown) => value },
  devlog: { query: api.functions.devlog.devlogSeenWeek, kept: (week: unknown) => (week === null ? null : { week, updatedAt: 0 }) },
} as const;

/** Few enough words for one frame (`MAX_FRAME_BYTES`). */
const WORDS_A_CARRY = 150;

/** What to send so the object holds `value`: one call, or several for a long list of added words. */
export function carryCalls(name: ChoiceName, value: Record<string, unknown> | null): Array<{ name: ChoiceName; value: Record<string, unknown> | null }> {
  const words = value !== null && Array.isArray(value.words) ? value.words : [];
  if (value === null || words.length <= WORDS_A_CARRY) return [{ name, value }];
  const calls = [];
  for (let at = 0; at < words.length; at += WORDS_A_CARRY) {
    const more = at + WORDS_A_CARRY < words.length;
    calls.push({ name, value: { ...value, words: words.slice(at, at + WORDS_A_CARRY), ...(more ? { more } : {}) } });
  }
  return calls;
}

type Rows = { workspaceId: string; choices: Partial<Record<ChoiceName, unknown>> };
type Listed = ReadonlyArray<{ workspaceId: Id<"workspaces">; kind: string; role: string }>;

const NONE: RequestForQueries = {};
const WORKSPACES: RequestForQueries = { workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} } };

export function useAccountChoice<T>(
  name: ChoiceName,
  signedIn: boolean,
): { value: T | null | undefined; run: (op: string, args: Record<string, unknown>) => Promise<unknown> } {
  const listed = useQueries(signedIn ? WORKSPACES : NONE).workspaces;
  const personal = Array.isArray(listed)
    ? (listed as Listed).find((workspace) => workspace.kind === "personal" && workspace.role === "owner")?.workspaceId ?? null
    : null;
  const { rows, run } = useObjectAccess<Rows>("person", personal, "choices");
  const choices = personal !== null && rows?.workspaceId === personal ? rows.choices : null;
  const missing = choices !== null && !(name in choices);

  const spec = useMemo<RequestForQueries>(() => (missing ? { old: { query: OLD[name].query, args: {} } } : NONE), [missing, name]);
  const old = useQueries(spec).old;
  const carrying = useRef(false);
  useEffect(() => {
    if (!missing || old === undefined || old instanceof Error || carrying.current) return;
    carrying.current = true;
    void (async () => {
      for (const call of carryCalls(name, OLD[name].kept(old) as Record<string, unknown> | null)) await run("carry_choice", call);
    })()
      // Not carried this time: the object's next answer still leaves it out, and it is asked again then.
      .catch(() => undefined)
      .finally(() => {
        carrying.current = false;
      });
  }, [missing, old, name, run, choices]);

  return { value: choices === null || missing ? undefined : (choices[name] as T | null), run };
}
