/**
 * Each computer is a note (docs/decisions/app-and-console/computers.md): `computers/<name>.md` in the computer's own
 * workspace, written from its row whenever a person or their agent adds, changes or disconnects it. The row in the
 * workspace object stays the source of truth; the note is generated, and a hand edit is replaced at the next change.
 *
 * WHERE IT IS WRITTEN. Here in the gateway, with the acting person's own session, by the same `write_note` and
 * `move_note` every client uses (as a bot's run transcript is, `botRunner/gate.js`), so the note gets its tree row,
 * the folder's own default visibility, its history, its backup copy and its search entry like any note. The object
 * cannot do that alone: a first note under a new top-level `computers/` folder is the control plane's to place
 * (`workspaceStore/createNote.js`), and a save's backup copy is only the gateway's to write.
 *
 * WHAT IT HOLDS. `computerNote` builds the text from a short list of the row's fields, each an enum, a whole number
 * or a string that passes its own pattern: name, owner's handle, system, memory, cores, runner, `when`, `bots`, `only_for_bots`,
 * slots. Nothing else of the row can reach it: not the public key, a grant, a pairing or sign-in code, an address,
 * the folders, the owner's id, the chats' rules or anything of a run (`machineNotes.test.mjs`).
 *
 * WHEN. `syncComputerNotes` runs after the app's set and disconnect, after Tex's own changes, and when the panel
 * lists the computers (which is what picks up one a runner's pairing just added: that call has no person's
 * session). It writes only what differs: the row keeps where its note is and a sum of its text (`note`,
 * `ws.machine.notes`), and a runner's status frames change neither. A note that cannot be written fails nothing:
 * the change stands, and the note is tried again at the next change.
 *
 * DISCONNECTED. Context has no delete (`archive_note` needs the note's etag and an archive folder), so the note is
 * rewritten to say the computer was disconnected, and its person archives it when they like.
 */

import { ownComputersOn } from "./ownComputers.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { callTexStore } from "../texStore/wire.js";

export const COMPUTERS_FOLDER = "computers";
const WHEN = ["never", "away", "always"];
const BOTS = ["none", "mine", "workspace"];
const SYSTEMS = ["macos", "linux", "windows"];
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** A runner's kind or version as a fact gives it: a word, never a path or an address. */
const RUNNER_WORD = /^[A-Za-z0-9][A-Za-z0-9+_-]{0,31}$/;
const RUNNER_VERSION = /^\d{1,5}(\.\d{1,5}){0,3}(-[A-Za-z0-9]{1,16})?$/;
/** After a note could not be written from a listing, that workspace's listings wait this long before trying again. */
export const LIST_RETRY_MS = 10 * 60 * 1000;

/** The name as a note says it: one line, no control characters. */
function plainName(name) {
  const said = String(name ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return said === "" ? "Computer" : said;
}

/** A name as a file's: lowercase letters and digits joined by dashes; `computer` when nothing is left. */
export function computerSlug(name) {
  const slug = plainName(name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return slug === "" ? "computer" : slug;
}

/** The first characters of a machine's id, for a name two computers share. */
const idPart = (id) => String(id ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "x";

const pathOf = (slug) => `${COMPUTERS_FOLDER}/${slug}.md`;

/**
 * Where a machine's note belongs: `computers/<slug>.md`, or with the id's first characters when another computer's
 * note already has that name. A machine keeps the path it has while its name still makes it.
 */
export function computerNotePath(machine, taken = new Set()) {
  const slug = computerSlug(machine.name);
  const own = pathOf(slug);
  const withId = pathOf(`${slug}-${idPart(machine.id)}`);
  const held = machine.note?.path;
  if (held === own || held === withId) return held;
  return taken.has(own) ? withId : own;
}

/** The runner's kind and version, where its facts carry them; null otherwise. */
function runnerOf(facts) {
  const raw = facts?.runner;
  const kind = typeof raw?.kind === "string" && RUNNER_WORD.test(raw.kind) ? raw.kind : null;
  const version = typeof raw === "string" ? raw : raw?.version;
  const safe = typeof version === "string" && RUNNER_VERSION.test(version) ? version : null;
  if (kind === null && safe === null) return null;
  return [kind, safe].filter(Boolean).join(" ");
}

const quoted = (value) => JSON.stringify(value);

/**
 * The note's whole text for a machine's row. `owner` is its owner's handle when the caller knows it (never an email,
 * never an id); a value that is not a handle is left out.
 */
export function computerNote(machine, { owner = null } = {}) {
  const name = plainName(machine.name);
  const handle = typeof owner === "string" ? owner.replace(/^@/, "") : "";
  const facts = machine.facts && typeof machine.facts === "object" ? machine.facts : {};
  const runner = runnerOf(facts);
  const slots = machine.limits?.slots;
  const lines = [
    "---",
    "kind: computer",
    `name: ${quoted(name)}`,
    ...(HANDLE.test(handle) ? [`owner: ${quoted(`@${handle}`)}`] : []),
    ...(SYSTEMS.includes(machine.os) ? [`system: ${machine.os}`] : []),
    ...(Number.isSafeInteger(facts.memoryMb) && facts.memoryMb > 0 ? [`memory_gb: ${Math.max(1, Math.round(facts.memoryMb / 1024))}`] : []),
    ...(Number.isSafeInteger(facts.cores) && facts.cores > 0 && facts.cores <= 1024 ? [`cores: ${facts.cores}`] : []),
    ...(runner !== null ? [`runner: ${quoted(runner)}`] : []),
    `when: ${WHEN.includes(machine.when) ? machine.when : "always"}`,
    `bots: ${BOTS.includes(machine.bots) ? machine.bots : "none"}`,
    ...(machine.dedicated === true ? ["only_for_bots: true"] : []),
    ...(Number.isSafeInteger(slots) && slots >= 1 && slots <= 64 ? [`slots: ${slots}`] : []),
    "---",
    "",
    `# ${name.replace(/^[#\s]+/, "") || "Computer"}`,
    "",
    "Context writes this note from the computer's settings, so anything typed here is replaced the next time they change. To change the computer, use the Computers panel or ask an agent.",
    "",
  ];
  return lines.join("\n");
}

/** The note of a computer that was disconnected: its name, and that it is gone. */
export function disconnectedNote(machine) {
  const name = plainName(machine.name);
  return [
    "---",
    "kind: computer",
    `name: ${quoted(name)}`,
    "connected: false",
    "---",
    "",
    `# ${name.replace(/^[#\s]+/, "") || "Computer"}`,
    "",
    "This computer was disconnected from Context, so nothing runs on it any more. Context wrote this note and will not change it again; archive it when it is no longer needed.",
    "",
  ].join("\n");
}

/** A short sum of a note's text (FNV-1a, 32 bits): only to tell an unchanged note from a changed one. */
export function sumOf(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The acting person's handle, when the session carries one. */
async function handleOf(session) {
  try {
    const { actorFor } = await import("../context/identity.js");
    const name = actorFor(session).name;
    const handle = typeof name === "string" ? name.replace(/^@/, "") : "";
    return HANDLE.test(handle) ? handle : null;
  } catch {
    return null;
  }
}

/**
 * The notes of one workspace as this session may write them, `{ save(path, content), move(from, to) }`, each
 * answering whether it was done; or null when this session cannot write there. The same store and the same tools a
 * client's call gets (`botRunner/gate.js` opens a bot's the same way).
 */
export async function openComputerNotes(env, session, controlPlane, workspaceId) {
  const { hasScope, SCOPE_WRITE, sessionForContext, storeForSession } = await import("../session.js");
  const covered = (session?.workspaces ?? []).find((entry) => entry.workspaceId === workspaceId);
  if (!covered || covered.homeOnly === true || covered.setupOnly === true) return null;
  const sibling = covered.workspaceId === session.workspaceId ? session : sessionForContext(session, covered.slug);
  if (sibling.workspaceId !== workspaceId || !hasScope(sibling, SCOPE_WRITE)) return null;
  const store = await storeForSession(sibling, env, controlPlane);
  const [{ attachLinkCalls }, { actorFor }, { callToolForSession }] = await Promise.all([import("../http/routing.js"), import("../context/identity.js"), import("../tools/session.js")]);
  attachLinkCalls(store, sibling, controlPlane, env);
  store.actor = actorFor(sibling);
  const done = async (name, args) => (await callToolForSession({ name, arguments: args }, store, sibling, { legacy: true }))?.isError !== true;
  return {
    // Path and text only: the note takes the visibility its folder gives a new note, and no call here widens it.
    save: (path, content) => done("write_note", { path, content }),
    move: (from, to) => done("move_note", { source: from, destination: to }),
  };
}

async function objectCall(env, workspaceId, op, fields) {
  const stub = workspaceStub(env, workspaceId);
  if (stub === null) return null;
  const response = await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ workspaceId, ...fields })));
  return await response.json();
}

/** Workspaces whose last listing could not write a note, and when: this isolate's memory only. */
const listFailedAt = new Map();

/** What a list of machines needs written, without asking anything: `[{ machine, path, content, sum, owner, from }]`. */
export function staleComputerNotes(machines, { actorUserId = null, actorHandle = null } = {}) {
  const rows = (Array.isArray(machines) ? machines : []).filter((machine) => machine && machine.mailOnly !== true && typeof machine.id === "string");
  const taken = new Set(rows.map((machine) => machine.note?.path).filter((path) => typeof path === "string"));
  const stale = [];
  for (const machine of rows) {
    // The owner's handle is known when they act; anyone else's change keeps the handle the note already has.
    const owner = machine.ownerId === actorUserId && actorHandle !== null ? actorHandle : machine.note?.owner ?? null;
    const content = computerNote(machine, { owner });
    const sum = sumOf(content);
    const path = computerNotePath(machine, new Set([...taken].filter((held) => held !== machine.note?.path)));
    taken.add(path);
    if (machine.note?.path === path && machine.note.sum === sum) continue;
    stale.push({ machine, path, content, sum, owner, from: typeof machine.note?.path === "string" && machine.note.path !== path ? machine.note.path : null });
  }
  return stale;
}

/**
 * Brings a workspace's computer notes up to its rows. Never throws and never fails the change it follows.
 *
 * @param {{ env: object, session: object, controlPlane: object, workspaceId: string }} where
 * @param {{ machines?: object[], removed?: object[], fromList?: boolean, notes?: object, call?: Function, now?: () => number }} [options]
 *   `machines`: the rows as the object just listed them (asked for when absent). `removed`: rows just disconnected,
 *   as they were. `fromList`: a listing, which writes only when a row's note is stale and backs off after a failure.
 * @returns {Promise<{ written: number, failed: number }>}
 */
export async function syncComputerNotes({ env, session, controlPlane, workspaceId }, options = {}) {
  const outcome = { written: 0, failed: 0 };
  if (!ownComputersOn(session)) return outcome;
  const now = options.now ?? (() => Date.now());
  try {
    const call = options.call ?? ((op, fields) => objectCall(env, workspaceId, op, fields));
    const fromList = options.fromList === true;
    if (fromList && now() - (listFailedAt.get(workspaceId) ?? -Infinity) < LIST_RETRY_MS) return outcome;
    let machines = options.machines;
    if (!Array.isArray(machines)) {
      const listed = await call("ws.machine.list", {});
      if (listed?.ok !== true) return outcome;
      machines = listed.machines;
    }
    const removed = (options.removed ?? []).filter((machine) => typeof machine?.note?.path === "string");
    const actorHandle = await handleOf(session);
    const stale = staleComputerNotes(machines, { actorUserId: session?.actorUserId ?? null, actorHandle });
    // A listing with nothing stale asks nothing more; a change also puts away what a computer that left on its own kept.
    if (fromList && stale.length === 0) return outcome;
    const gone = new Map(removed.map((machine) => [machine.id, machine]));
    if (!fromList) for (const left of (await call("ws.machine.notes", {}).catch(() => null))?.gone ?? []) if (!gone.has(left.id)) gone.set(left.id, { id: left.id, name: nameFromPath(left.path), note: { path: left.path } });
    if (stale.length === 0 && gone.size === 0) return outcome;

    const notes = options.notes ?? (await openComputerNotes(env, session, controlPlane, workspaceId));
    if (notes === null) return outcome;
    const record = [];
    const attempt = async (work) => {
      try {
        return (await work()) === true;
      } catch {
        return false;
      }
    };
    for (const { machine, path, content, sum, owner, from } of stale) {
      // Renamed: the note moves, with its history; one that can't (it was moved or archived by hand) is written new.
      if (from !== null) await attempt(() => notes.move(from, path));
      if (await attempt(() => notes.save(path, content))) {
        outcome.written += 1;
        record.push({ id: machine.id, note: { path, sum, ...(owner ? { owner } : {}) } });
      } else {
        outcome.failed += 1;
      }
    }
    // A path a connected computer's note has now (the same computer paired again) is that computer's, never overwritten.
    const live = new Set([...machines.map((machine) => machine?.note?.path), ...stale.map((entry) => entry.path)]);
    for (const machine of gone.values()) {
      if (live.has(machine.note.path)) {
        record.push({ id: machine.id, note: null });
      } else if (await attempt(() => notes.save(machine.note.path, disconnectedNote(machine)))) {
        outcome.written += 1;
        record.push({ id: machine.id, note: null });
      } else {
        outcome.failed += 1;
      }
    }
    if (record.length > 0) await call("ws.machine.notes", { record }).catch(() => null);
    if (outcome.failed > 0 && fromList) listFailedAt.set(workspaceId, now());
    if (outcome.failed === 0) listFailedAt.delete(workspaceId);
    // Counts only: never a path, a name or a note's text.
    if (outcome.failed > 0) console.log(JSON.stringify({ event: "computer_notes_failed", workspaceId, failed: outcome.failed, written: outcome.written }));
  } catch {
    if (options.fromList === true) listFailedAt.set(workspaceId, now());
  }
  return outcome;
}

/** A name for a computer known only by its note's path (one that left on its own). */
function nameFromPath(path) {
  return String(path).slice(COMPUTERS_FOLDER.length + 1, -3).replace(/-/g, " ") || "Computer";
}
