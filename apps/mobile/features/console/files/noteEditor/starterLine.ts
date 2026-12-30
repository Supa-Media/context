import {
  PLACEHOLDER,
  STARTER_KEY as SHARED_STARTER_KEY,
  STARTER_KINDS,
  STATUS,
  starterIdOf,
  starterKindOf,
  type StarterKind,
} from "@context/shared/src/starterNotes.cjs";
import { properties } from "../frontmatter";

/**
 * The plain line a starter note reads (SUPA-205).
 *
 * A new workspace opens on "Start here" instead of a blank page, and older ones
 * on three more notes (`packages/shared/src/starterNotes.cjs`, which lays the
 * note down and holds the words). Each carries `starter: web` or, for a Tex
 * sign-up, `starter: tex`. The reader says so in one muted line under the title,
 * with what can be done about it: no pill, no dot, no pop-up (UI guide sections 3
 * and 7; mock: @supa projects/context-onboarding-polish, Dev2, 2026-12-29).
 *
 * The words are the shared module's `STATUS`, by kind and by which starter the
 * note is. A starter moved or renamed is still a starter; it reads the kind's
 * plain "Starter note" rather than a claim about where its words came from.
 * Any other value, or none, draws nothing.
 */
export const STARTER_KEY = SHARED_STARTER_KEY;

/** What somebody who can edit the note reads after the line's own words, and the link that ends it. */
export const STARTER_OFFER = " · Edit it or\u00a0";
export const STARTER_TRASH = "move it to trash";

function starterKind(frontmatter: string): StarterKind | null {
  const row = properties(frontmatter).find((property) => property.key === STARTER_KEY);
  if (row === undefined) return null;
  const value = row.value.trim().toLowerCase();
  return (STARTER_KINDS as readonly string[]).includes(value) ? (value as StarterKind) : null;
}

export function starterLineWords(frontmatter: string, path: string | null = null): string | null {
  const kind = starterKind(frontmatter);
  if (kind === null) return null;
  const id = path === null ? null : starterIdOf(path);
  return STATUS[kind][id ?? "ask"];
}

/**
 * Whether the frontmatter holds nothing but the starter mark.
 *
 * The Properties row opens on "1 property" for a note with one field; on a
 * starter note that row would be the first thing a new person meets, about a
 * key they never wrote. So a note whose only fields are `starter:` (and the
 * store's dates) shows the line
 * and no Properties row. The key stays in the file, untouched.
 */
export function onlyStarterMark(frontmatter: string): boolean {
  const rows = properties(frontmatter);
  return rows.some((row) => row.key === STARTER_KEY) && rows.every((row) => STARTER_ONLY_KEYS.has(row.key));
}

/**
 * The keys a starter note may carry and still open as only a starter: the mark
 * itself, and the `created:` / `modified:` dates the note store stamps on every
 * note it saves (#607). Those dates are the store's bookkeeping, not something
 * the person wrote, so they do not bring back a "3 properties" row on a note
 * nobody has touched.
 */
const STARTER_ONLY_KEYS = new Set([STARTER_KEY, "created", "modified"]);

/**
 * The hint drawn in a web starter's empty item (`starterItemHint.ts`), or null.
 *
 * Only the web starters carry one, and only "What I'm working on" and "People"
 * at the workspace's root: a Tex starter is filled from its person's chats, and
 * any other note is somebody's own. The hint is drawn, never written.
 */
export function starterItemPlaceholder(text: string, path: string | null): string | null {
  if (path === null || starterKindOf(text) !== "web") return null;
  const id = starterIdOf(path);
  return id === "work" || id === "people" ? PLACEHOLDER[id] : null;
}

/** Whether this note is the Ask Tex starter, which carries the Ask Tex button. */
export function isAskStarter(text: string, path: string | null): boolean {
  return path !== null && starterIdOf(path) === "ask" && starterKindOf(text) !== null;
}
