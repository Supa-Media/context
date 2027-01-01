/**
 * Where one mail thread stands, as one short line of plain words under a thread's opener: waiting on someone in amber
 * underline, answered in green, open or closed in plain grey (`threads.ts` `stateWords`; `projects/mail-threading`,
 * draft 3 §3). Agent Mail draws it under a thread's opener and an area's panel under each thread it lists, so the two
 * read the same. Status is `StatusWords` only: no dot, no pill.
 */

import { StatusWords, type StatusTone } from "../../../design/components/StatusWords";
import type { StateWords } from "./threads";

/** A wait is `waiting`, an answer `ok`, and every other state plain `done` grey. */
const toneOf = (tone: StateWords["tone"]): StatusTone => (tone === "warn" ? "waiting" : tone === "ok" ? "ok" : "quiet");

export function ThreadState({ state, lead, testID = "mail-thread-state" }: { state: StateWords; lead?: string; testID?: string }) {
  return (
    <StatusWords tone={toneOf(state.tone)} testID={testID} numberOfLines={1}>
      {lead ? `${lead} · ${state.words}` : state.words}
    </StatusWords>
  );
}
