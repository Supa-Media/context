/**
 * Position memory (SUPA-235, `@supa projects/organization-and-authority/position-memory/brief.md`): working knowledge
 * kept with a position, not with whoever holds it, so the next holder picks up the job.
 *
 *   organization/positions/<slug>/          the folder named by the position's slug (`positionPaths.js`)
 *     about.md      the position's note and charter      as any note: its workspace role and access decide
 *     MEMORY.md     short index of current knowledge     holder, its assistant, an owner
 *     lessons/      corrections and when they apply       holder, its assistant, an owner
 *     playbooks/    repeatable, verified procedures       holder, its assistant, an owner
 *     handovers/    outstanding work and the next check   holder, its assistant, an owner
 *     routines/     the seat's recurring jobs, run for     holder, its assistant, an owner
 *                   whoever holds it (`positionRoutines.js`)
 *     ask-rules/    how a kind of ask is settled, a rule  holder, its assistant, an owner
 *                   a note (`asks/ruleNote.js`)
 *     AGENTS.md     approved operating instructions       an owner only
 *     decisions/    links to authoritative decisions      an owner only
 *
 * Who may act for a position is read from the org chart on every call (`former-position-holders.md`): its bot
 * holder through this connection's bound bots, its person holder signed in, or an Executive assistant holding a
 * power for the person whose `positions` include it (`assistantPowers.js`). A position adds no note reach (`canSee` is
 * unchanged): these rules decide who writes a position's records and whose search reaches them, nothing else.
 *
 * A record's `position:` is the permanent ID (`pos-N`), so a rename never changes what it says; the folder follows
 * the slug. A save or search aimed at the `pos-N` or an old alias folder is pointed at the slug folder.
 *
 * Every function here is pure; `tools/notes/positionMemorySave.js` reads the chart and the bound bots for them.
 */
import { ACTING_POWERS, actingLabel, assistantsWithPower } from "../seats/assistantPowers.js";
import { positionByIdOrAlias } from "../seats/positionIds.js";
import { folderOfSeat, POSITIONS_ROOT } from "../seats/positionPaths.js";

export { POSITIONS_ROOT };
/** Records a holder keeps; the rest of a position folder is an owner's (instructions and policy are not lessons). */
const HOLDER_PARTS = new Set(["MEMORY.md", "lessons", "playbooks", "handovers", "routines", "ask-rules"]);
const OWNER_PARTS = new Set(["AGENTS.md", "decisions"]);
/** The position's own note: written and searched like any note, so the chart editor keeps working for editors. */
export const NOTE_PART = "about.md";
/** Records signed with who wrote them and for which position. */
const FILE_PARTS = new Set(["MEMORY.md", "AGENTS.md", NOTE_PART]);
export const SIGNED_PARTS = new Set(["lessons", "playbooks", "handovers", "ask-rules"]);
const FOLDER = /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})\/(.+)$/;

/**
 * `{ folder, part }` for a path inside a position's folder (`part` is its first segment), or null. The position's
 * note `<slug>/about.md` has part `about.md` and is not memory; a flat `<slug>.md` not yet moved is outside any folder.
 */
export function memoryPathOf(path) {
  const match = typeof path === "string" ? FOLDER.exec(path.replace(/\/+$/, "")) : null;
  if (!match) return null;
  const [first, ...rest] = match[2].split("/");
  if (!first) return null;
  // A file part (`MEMORY.md`) must be the whole rest of the path; a folder part (`lessons`) must hold something.
  const file = FILE_PARTS.has(first);
  const known = (HOLDER_PARTS.has(first) || OWNER_PARTS.has(first) || first === NOTE_PART) && file === (rest.length === 0);
  const part = known ? first : "other";
  return { folder: match[1], part };
}

/** The folder a position's memory lives in, from its folder name (`folderOfSeat`). */
export function memoryPrefixOf(folder) {
  return `${POSITIONS_ROOT}/${folder}`;
}

/** Whether a search prefix points into a position's folder (`organization/positions/<id>` or below). */
export function memoryFolderOfPrefix(prefix) {
  const match = typeof prefix === "string" ? /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})(?:\/.*)?$/.exec(prefix.replace(/\/+$/, "")) : null;
  return match ? match[1] : null;
}

/** Whether a search hit is a position's held record, kept out of a search not aimed at that position. */
export function isMemoryRecord(path) {
  const found = memoryPathOf(path);
  return Boolean(found && found.part !== "other" && found.part !== NOTE_PART);
}

const named = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Who this caller acts as for the position named `folder` (its ID or alias), or a refusal.
 *
 * @param {object} input
 * @param {Array<{id: string, kind: string, actor?: string|null, aliases?: string[]}>|null} input.seats the published
 *   chart's positions (read from the position notes), or null when there are none
 * @param {object[]} input.links the chart's published links
 * @param {string} input.folder the position ID or alias the path or search names
 * @param {"read"|"write"} input.mode
 * @param {string} [input.part] for a write, the record part (`memoryPathOf`)
 * @param {string[]} input.bots the bots this connection is bound as; empty for a person signed in
 * @param {string|null} input.userId the signed-in account
 * @param {boolean} input.owner whether the signed-in person owns the workspace (and acts as no bot)
 * @param {string|null} [input.under] for an assistant, the power it says it acts under
 * @param {number} input.now
 * @returns {{ok: true, position: string, folder: string, author: string} | {ok: false, error: "access" | "wrong-place"}}
 *   `position` is the permanent ID records are signed with; `folder` is where they live.
 */
export function memoryAccess({ seats, links, folder, mode, part = null, bots = [], userId = null, owner = false, under = null, now }) {
  const human = !bots.length;
  const seat = Array.isArray(seats) ? positionByIdOrAlias(seats, folder) : null;
  const asOwner = human && owner && named(userId);
  if (mode === "write" && part === "other") return { ok: false, error: "wrong-place" };
  if (!seat) {
    // No published position by that name: only an owner may lay out a folder before the chart names it.
    return asOwner ? { ok: true, position: folder, folder, author: `${userId} as owner` } : { ok: false, error: "access" };
  }
  const home = folderOfSeat(seat);
  if (mode === "write" && OWNER_PARTS.has(part)) {
    return asOwner ? { ok: true, position: seat.id, folder: home, author: `${userId} as owner` } : { ok: false, error: "access" };
  }
  if (named(seat.actor)) {
    // The holder writes as itself; an `under:` it left in the text changes nothing.
    if (seat.kind === "bot" && bots.includes(seat.actor)) return { ok: true, position: seat.id, folder: home, author: `${seat.actor} for ${seat.id}` };
    if (seat.kind === "human" && human && userId === seat.actor) return { ok: true, position: seat.id, folder: home, author: `${seat.actor} for ${seat.id}` };
  }
  if (!human && seat.kind === "human" && named(seat.actor) && Array.isArray(links)) {
    const powers = named(under) ? (ACTING_POWERS.includes(under) ? [under] : []) : ACTING_POWERS;
    const positions = seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
    for (const power of powers) {
      const assistant = assistantsWithPower(positions, links, seat.id, power, now).find((a) => bots.includes(a.actor));
      if (assistant) return { ok: true, position: seat.id, folder: home, author: actingLabel(assistant.actor, seat.actor, power) };
    }
  }
  if (asOwner) return { ok: true, position: seat.id, folder: home, author: `${userId} as owner` };
  return { ok: false, error: "access" };
}

/** `position:` in a note's front matter, or null. */
export function positionClaimOf(content) {
  const head = typeof content === "string" ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "" : "";
  const said = /^position:[ \t]*["']?([^"'\r\n]*?)["']?[ \t]*$/m.exec(head)?.[1] ?? "";
  return said.trim() || null;
}

/**
 * Whether a save is a position's record aimed at a bot's own folder: a note in `bots/` whose front matter names a
 * `position:`. Its place is the position's folder, so the next holder finds it.
 */
export function wrongPlace(path, content) {
  return typeof path === "string" && /^bots\//.test(path) && positionClaimOf(content) !== null;
}

/**
 * `content` with `position:` and `written_by:` set in its front matter (added, or replaced when present), so every
 * lesson says who wrote it and for which position: "Vale for pos-3", "Quill for Lee, under obligations".
 */
export function signRecord(content, { position, author }) {
  const quote = (value) => JSON.stringify(String(value));
  const lines = { position: `position: ${quote(position)}`, written_by: `written_by: ${quote(author)}` };
  const text = typeof content === "string" ? content : "";
  const match = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!match) return `---\n${lines.position}\n${lines.written_by}\n---\n${text}`;
  let head = match[1];
  for (const [key, line] of Object.entries(lines)) {
    const pattern = new RegExp(`^${key}:.*$`, "m");
    head = pattern.test(head) ? head.replace(pattern, line) : `${head}\n${line}`;
  }
  return `---\n${head}\n---${match[2]}${text.slice(match[0].length)}`;
}
