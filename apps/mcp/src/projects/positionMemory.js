/**
 * Position memory (SUPA-235, `@supa projects/organization-and-authority/position-memory/brief.md`): working knowledge
 * kept with a position, not with whoever holds it, so the next holder picks up the job.
 *
 *   organization/positions/<pos-N or alias>/
 *     MEMORY.md     short index of current knowledge     holder, its assistant, an owner
 *     lessons/      corrections and when they apply       holder, its assistant, an owner
 *     playbooks/    repeatable, verified procedures       holder, its assistant, an owner
 *     handovers/    outstanding work and the next check   holder, its assistant, an owner
 *     AGENTS.md     approved operating instructions       an owner only
 *     about.md      the charter                           an owner only
 *     decisions/    links to authoritative decisions      an owner only
 *
 * Who may act for a position is read from the published chart on every call (`former-position-holders.md`): its bot
 * holder through this connection's bound bots, its person holder signed in, or an Executive assistant holding a
 * power for the person whose `positions` include it (`assistantPowers.js`). A position adds no note reach (`canSee` is
 * unchanged): these rules decide who writes a position's records and whose search reaches them, nothing else.
 *
 * Every function here is pure; `tools/notes/positionMemorySave.js` reads the chart and the bound bots for them.
 */
import { ACTING_POWERS, actingLabel, assistantsWithPower } from "./assistantPowers.js";
import { positionByIdOrAlias } from "./positionIds.js";

export const POSITIONS_ROOT = "organization/positions";
/** Records a holder keeps; the rest of a position folder is an owner's (instructions and policy are not lessons). */
const HOLDER_PARTS = new Set(["MEMORY.md", "lessons", "playbooks", "handovers"]);
const OWNER_PARTS = new Set(["AGENTS.md", "about.md", "decisions"]);
/** Records signed with who wrote them and for which position. */
const FILE_PARTS = new Set(["MEMORY.md", "AGENTS.md", "about.md"]);
export const SIGNED_PARTS = new Set(["lessons", "playbooks", "handovers"]);
const FOLDER = /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})\/(.+)$/;

/**
 * `{ folder, part }` for a path inside a position's folder (`part` is its first segment), or null. A flat
 * `organization/positions/cto.md` is a position's note, not its memory, and is left as it is.
 */
export function memoryPathOf(path) {
  const match = typeof path === "string" ? FOLDER.exec(path.replace(/\/+$/, "")) : null;
  if (!match) return null;
  const [first, ...rest] = match[2].split("/");
  if (!first) return null;
  // A file part (`MEMORY.md`) must be the whole rest of the path; a folder part (`lessons`) must hold something.
  const file = FILE_PARTS.has(first);
  const known = (HOLDER_PARTS.has(first) || OWNER_PARTS.has(first)) && file === (rest.length === 0);
  const part = known ? first : "other";
  return { folder: match[1], part };
}

/** The folder searched for a position's memory: its permanent ID's. */
export function memoryPrefixOf(positionId) {
  return `${POSITIONS_ROOT}/${positionId}`;
}

/** Whether a search prefix points into a position's folder (`organization/positions/<id>` or below). */
export function memoryFolderOfPrefix(prefix) {
  const match = typeof prefix === "string" ? /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})(?:\/.*)?$/.exec(prefix.replace(/\/+$/, "")) : null;
  return match ? match[1] : null;
}

/** Whether a search hit is a position's held record, kept out of a search not aimed at that position. */
export function isMemoryRecord(path) {
  const found = memoryPathOf(path);
  return Boolean(found && found.part !== "other");
}

const named = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Who this caller acts as for the position named `folder` (its ID or alias), or a refusal.
 *
 * @param {object} input
 * @param {Array<{id: string, kind: string, actor?: string|null, aliases?: string[]}>|null} input.seats the published
 *   chart's positions (`mailSeats`), or null when no chart is published
 * @param {object[]} input.links the published chart's links
 * @param {string} input.folder the position ID or alias the path or search names
 * @param {"read"|"write"} input.mode
 * @param {string} [input.part] for a write, the record part (`memoryPathOf`)
 * @param {string[]} input.bots the bots this connection is bound as; empty for a person signed in
 * @param {string|null} input.userId the signed-in account
 * @param {boolean} input.owner whether the signed-in person owns the workspace (and acts as no bot)
 * @param {string|null} [input.under] for an assistant, the power it says it acts under
 * @param {number} input.now
 * @returns {{ok: true, position: string, author: string} | {ok: false, error: "access" | "wrong-place"}}
 */
export function memoryAccess({ seats, links, folder, mode, part = null, bots = [], userId = null, owner = false, under = null, now }) {
  const human = !bots.length;
  const seat = Array.isArray(seats) ? positionByIdOrAlias(seats, folder) : null;
  const asOwner = human && owner && named(userId);
  if (mode === "write" && part === "other") return { ok: false, error: "wrong-place" };
  if (!seat) {
    // No published position by that name: only an owner may lay out a folder before the chart names it.
    return asOwner ? { ok: true, position: folder, author: `${userId} as owner` } : { ok: false, error: "access" };
  }
  if (mode === "write" && OWNER_PARTS.has(part)) {
    return asOwner ? { ok: true, position: seat.id, author: `${userId} as owner` } : { ok: false, error: "access" };
  }
  if (named(seat.actor)) {
    // The holder writes as itself; an `under:` it left in the text changes nothing.
    if (seat.kind === "bot" && bots.includes(seat.actor)) return { ok: true, position: seat.id, author: `${seat.actor} for ${seat.id}` };
    if (seat.kind === "human" && human && userId === seat.actor) return { ok: true, position: seat.id, author: `${seat.actor} for ${seat.id}` };
  }
  if (!human && seat.kind === "human" && named(seat.actor) && Array.isArray(links)) {
    const powers = named(under) ? (ACTING_POWERS.includes(under) ? [under] : []) : ACTING_POWERS;
    const positions = seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
    for (const power of powers) {
      const assistant = assistantsWithPower(positions, links, seat.id, power, now).find((a) => bots.includes(a.actor));
      if (assistant) return { ok: true, position: seat.id, author: actingLabel(assistant.actor, seat.actor, power) };
    }
  }
  if (asOwner) return { ok: true, position: seat.id, author: `${userId} as owner` };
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
