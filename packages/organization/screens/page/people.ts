/**
 * People on the org's pages are named by their `@handle` (Dev2, Dec 16, 2026: "humans should have their handle used
 * here"). A position note keeps a person as their account id (`actor:`), which nobody can read; the workspace's
 * members say which handle each account has. Pure; `peopleNames.ts` binds it to the console.
 */
import type { ConsoleMember } from "@context/organization/host/notes";

/** Account id to `@handle` (or the member's name when they have no handle yet). */
export function peopleNames(members: readonly Pick<ConsoleMember, "userId" | "handle" | "name">[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const member of members) {
    const words = member.handle ? `@${member.handle.replace(/^@/, "")}` : member.name?.trim();
    if (words) out.set(member.userId, words);
  }
  return out;
}

/** A Convex account id: what the chart keeps for a person. */
const ACCOUNT_ID = /^[a-z0-9]{24,40}$/;

/** A person's words for an `actor`: their handle, else never the raw account id. */
export function personWords(actor: string, people: ReadonlyMap<string, string>): string {
  const known = people.get(actor);
  if (known) return known;
  if (actor.startsWith("@")) return actor;
  return ACCOUNT_ID.test(actor) ? "Someone outside the workspace" : `@${actor}`;
}

