/**
 * What @shared calls a note and its sharer (board A2, Dev2 2026-10-14): the
 * note's own title and the person's name, rather than a file name and a handle.
 *
 * The title is the note's front matter `title:` or first heading, read from its workspace object
 * (`functions/sharedTitles.ts`). A sealed note has none and falls back to its file name.
 */

import type { QueryCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";

/** Long enough for any real title, short enough that a row cannot carry a paragraph. */
const MAX_TITLE = 200;

function oneLine(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const line = text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE);
  return line === "" ? null : line;
}

/** A props row's title: front matter `title:` first, then its first heading. */
export function titleFromProps(props: string | undefined): string | null {
  if (props === undefined) return null;
  let parsed: { heading?: unknown; properties?: Record<string, unknown> };
  try {
    parsed = JSON.parse(props);
  } catch {
    return null;
  }
  return oneLine(parsed.properties?.title) ?? oneLine(parsed.heading);
}

/** The sharer's own name, as their account spells it, or `null` for one with none. */
export async function sharerName(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const user = await ctx.db.get(userId);
  return oneLine(user?.name);
}
