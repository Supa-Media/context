/**
 * Who can read a mail note, said under the box before anything is sent (agent mail v2, change 10: "every thread shows
 * who can read it before you send"; Seyi, 2026-12-05).
 *
 * Nothing here evaluates `privacy.md`. The note's `visibility` and `exception` come back on the same read that opens
 * the conversation (`readNote`, through `effectiveVisibility` at the reader's own scope); this only says that answer
 * in words, with the share dialog's own names (`privacy/audience.ts`), so mail and the share dialog describe an
 * audience the same way.
 */

import { isListToken, type Visibility } from "@context/mail/host/notes";
import { type AudienceContext, audienceSource, contextHandle } from "@context/mail/host/people";

export interface NoteAudience {
  readonly visibility: Visibility;
  readonly exception: boolean;
}

/** The audience a read answered, or null when it said none (an older gateway, a sealed note). */
export function audienceOfRead(note: { readonly visibility?: unknown; readonly exception?: unknown }): NoteAudience | null {
  if (typeof note.visibility !== "string" || note.visibility.trim() === "") return null;
  return { visibility: note.visibility as Visibility, exception: note.exception === true };
}

/** "Everyone in @supa can read this mail · Inherited from its folder". */
export function readersLine(audience: NoteAudience, context: AudienceContext): string {
  return `${whoReads(audience.visibility, context)} can read this mail · ${audienceSource(audience.exception, "file")}`;
}

function whoReads(visibility: Visibility, context: AudienceContext): string {
  if (visibility === "team") return `Everyone in ${contextHandle(context.slug)}`;
  if (visibility === "private") {
    if (context.kind === "personal" && context.viewerIsOwner) return "Only you";
    return `Only the owners of ${contextHandle(context.slug)}`;
  }
  if (isListToken(visibility)) return "Only the people it is shared with and the owners";
  return `Only ${visibility} and the owners`;
}
