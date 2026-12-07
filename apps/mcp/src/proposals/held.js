/**
 * The door's answer for a held write (`gate.js`): each held field kept as a proposal, and the lines that tell the
 * agent what happened. The answer says "proposed, waiting for a person" with each id, that only a person approves,
 * and how to read and withdraw its own (`fetch "proposals:"`, `write` action `withdraw`). The note's app link is
 * added by the caller's link step (`notes/appLink.js`), which the agent is told to hand the person.
 */

import { writerActor } from "../live/activityBot.js";
import { currentVersion, versionMatches } from "../notes/version.js";
import { proposeField, proposerOf } from "./fieldProposals.js";

const shownValue = (value) => (value === null ? "(none)" : Array.isArray(value) ? value.join(", ") : value);

/** Keeps each held field as a proposal; answers the lines for the write's result. */
export async function recordHeld(store, path, held, { mailbox = null, as = null } = {}) {
  if (held.length === 0) return [];
  const shown = await writerActor(store, { path, mailbox, as }).catch(() => null);
  const proposer = proposerOf(store.actor, shown);
  const lines = [];
  for (const { field, value, from } of held) {
    const made = await proposeField(store, { path, field, value, from, proposer });
    if (!made.ok) {
      lines.push(`not proposed: ${field} ${shownValue(value)} (this workspace already holds the most proposals it keeps; a person answers some first). The note keeps ${field} ${shownValue(from)}.`);
      continue;
    }
    lines.push(`proposed, waiting for a person: ${field} ${shownValue(value)} (was ${shownValue(from)}), id ${made.record.id}${made.replaced ? ", replacing the earlier proposal for this field" : ""}`);
  }
  lines.push(
    "The note keeps its current value until a person approves in the Context app; an agent cannot approve. Give the person the note's link so they can answer it on the project's row. " +
      'Read your proposals with fetch "proposals:"; take one back with write action withdraw, args { id }.',
  );
  return lines;
}

/** The whole answer when the save changed nothing but held fields: nothing was written. */
export function proposedOnly(path, lines) {
  return `proposed: ${path} (nothing written; the note is unchanged)\n${lines.join("\n")}`;
}

/**
 * Whether a save that changed only held fields was made from the note as it is now, so it can answer "nothing
 * written". `existing` is the stored object, `stored` its text. A note with editing history is at its document's
 * `c2.` version, which never equals the object's etag; a version that cannot be read is not current, and the save
 * goes on to the normal path, which refuses or merges it as any other.
 */
export async function heldEtagCurrent(store, path, existing, stored, expected) {
  if (expected === undefined || expected === existing?.etag) return true;
  if (!existing) return false;
  try {
    const { document } = await currentVersion(store, path, existing, stored);
    return versionMatches(expected, { document, rawEtag: existing.etag });
  } catch {
    return false;
  }
}
