/**
 * `tex_lab_counts`: HOW OFTEN EACH STEP OF TEX RAN ACROSS EVERY TEX CHAT, COUNTS ONLY (`tex_dev node_stats { all: true
 * }`; Sayo through Billy, 2026-12-04: "Yes to staff counts-only stats across all chats". Counts only: runs, failed,
 * timings, and no message text).
 *
 * `node_stats` reads its caller's own chats through `tex_lab_ledger`, a chat at a time, by owner. Reading every chat
 * that way would hand Tex's Worker every owner and every entry. This action is the narrower door: Context lists the
 * chats, reads them and counts them here, and only numbers leave.
 *
 *   - Only Tex's own code reaches it (`callTexAction`, the Tex service's door over the `TexMcp` binding), never a
 *     model's tool call: it is not in the registry. It reads; nothing here changes a ledger.
 *   - Before anything is opened, the control plane is asked on the session's own token for every chat's owner
 *     (`/gateway/tex/lab-all-chats`, `labWho.allChats`): developers only (staff who own or edit the pinned context,
 *     on their own AI client). Every other answer, a failure included, is the same refusal, and nothing is opened.
 *   - The owners stay here: the answer names no chat, owner, person, turn or entry, and carries no text. Each chat is
 *     read as its people read it outside a turn (`sealedLedger.js`), so nothing a sealed read hides is counted.
 *   - The step names in the answer are only the ones the caller named (`nodes`, `steps`; Tex's config): any other
 *     node's runs are counted under `other`, and any other Worker step is not counted. A log never names a key here.
 *
 * Args: `{ since, until, nodes, steps }`: the window (ms, at most `MAX_WINDOW_MS`), the config's node ids, and the
 * texting Worker's step names to count. Answer `{ value: { chats, cut, unread, replies, waits, nodes, steps } }`:
 * `chats` the number of chats read, `cut` whether the list or a chat's window was cut short, `unread` chats that
 * could not be read, `replies` reply entries, `waits` each reply's wait (ms), and per name `{ runs, failed, turns, ms }`
 * (`ms`: each run's time, for a median). Numbers only.
 */

import { TEX_LAB_COUNTS_ACTION, labLedgerChatOf, labLedgerOwner } from "../../../../packages/shared/src/texContract/labLedger.cjs";
import { ledgerFor } from "../texStore/wire.js";
import { sealedLedger } from "../texStore/sealedLedger.js";
import { toolError } from "./results.js";

export { TEX_LAB_COUNTS_ACTION };
export const REFUSED = "Counts across every chat are for Tex's developers.";
/** The longest window one call counts. */
export const MAX_WINDOW_MS = 31 * 86_400_000;
/** The shortest. See `texLabCountsAction`. */
export const MIN_WINDOW_MS = 3_600_000;
/** Entries one chat's read takes; a busier window is cut and says so. */
export const MAX_ENTRIES_PER_CHAT = 20_000;
const PAGE = 5_000;
/** Chats read at once. */
const AT_ONCE = 8;
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const MAX_NAMES = 200;
export const OTHER = "other";

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const msOf = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : null);

/** A list of step names the caller counts by, or null when it is not one. */
function namesOf(value) {
  if (!Array.isArray(value) || value.length > MAX_NAMES) return null;
  if (!value.every((name) => typeof name === "string" && NAME.test(name) && name !== OTHER)) return null;
  return new Set(value);
}

/**
 * One entry as what the count needs: `{ node, ok, ms, turn }` for a graph node's run, `{ step, ok, ms }` for a texting
 * Worker step, `{ wait }` for a reply (its `timing.waitMs`, or null), or null. The same reading as Tex's `node_stats`
 * (`Supa-Media/tex:lab/gateway/texDev/nodeStats.js` `runOf`); nothing else of the entry is kept.
 */
export function projectEntry(entry) {
  if (!isObject(entry)) return null;
  if (entry.kind === "reply") return { wait: msOf(entry.timing?.waitMs) };
  if (entry.kind !== "step") return null;
  if (entry.step === "node" && typeof entry.name === "string" && entry.name !== "") {
    const out = isObject(entry.output) ? entry.output : null;
    const failed = entry.ok === false || out?.failed === true || out?.outcome === "failed";
    return { node: entry.name, ok: !failed, ms: msOf(entry.own) ?? msOf(entry.ms), turn: typeof entry.turn === "string" || Number.isFinite(entry.turn) ? entry.turn : null };
  }
  // The texting Worker's own steps (`step: { name, ok, ms }`); Text them's delivery is counted with the gateway's send.
  if (isObject(entry.step) && typeof entry.step.name === "string") {
    if (entry.step.name === "send" && entry.step.of === "delivery") return null;
    return { step: entry.step.name, ok: entry.step.ok !== false, ms: msOf(entry.step.ms) };
  }
  // The same steps as a history file keeps them once written: `step: "<name>"`; a `send` kept this way is the delivery.
  if (typeof entry.step === "string" && entry.step !== "send" && entry.step !== "node") return { step: entry.step, ok: entry.ok !== false, ms: msOf(entry.ms) };
  return null;
}

/** Every step and reply entry of one chat in the window, a page at a time, up to the cap. */
async function entriesOf(ledger, chat, since, until) {
  const out = [];
  let after = null;
  for (;;) {
    const read = await ledger.read(chat, { since, until, kinds: ["step", "reply"], limit: PAGE, ...(after === null ? {} : { after }) });
    const entries = Array.isArray(read?.entries) ? read.entries : [];
    out.push(...entries);
    const more = Number.isSafeInteger(read?.next);
    if (!more || out.length >= MAX_ENTRIES_PER_CHAT) return { entries: out, cut: more };
    after = read.next;
  }
}

const row = () => ({ runs: 0, failed: 0, ms: [] });

/** The counts over every chat's entries: `chats` is a list of entry lists, one per chat, never named. */
export function countAll(chats, nodes, steps) {
  const byNode = new Map();
  const turns = new Map();
  const byStep = new Map();
  const waits = [];
  let replies = 0;
  chats.forEach((entries, index) => {
    for (const entry of entries) {
      const run = projectEntry(entry);
      if (run === null) continue;
      if ("wait" in run) {
        replies += 1;
        if (run.wait !== null) waits.push(run.wait);
        continue;
      }
      let into;
      let name;
      if ("node" in run) {
        name = nodes.has(run.node) ? run.node : OTHER;
        into = byNode;
        if (run.turn !== null) {
          const seen = turns.get(name) ?? new Set();
          seen.add(`${index}\u0000${run.turn}`);
          turns.set(name, seen);
        }
      } else {
        if (!steps.has(run.step)) continue;
        name = run.step;
        into = byStep;
      }
      const r = into.get(name) ?? row();
      r.runs += 1;
      if (!run.ok) r.failed += 1;
      if (run.ms !== null) r.ms.push(run.ms);
      into.set(name, r);
    }
  });
  const nodeRows = Object.fromEntries([...byNode].map(([name, r]) => [name, { ...r, turns: turns.get(name)?.size ?? 0 }]));
  return { replies, waits, nodes: nodeRows, steps: Object.fromEntries(byStep) };
}

/**
 * One `tex_lab_counts` call as `session`. `door` is what the `TexMcp` binding hands over (`env`, `controlPlane`);
 * `door.ledgerOf(owner)` is a test's seam for an owner's ledger.
 */
export async function texLabCountsAction(args, session, door = {}) {
  const a = isObject(args) ? args : {};
  const since = a.since;
  const until = a.until;
  /*
    The window has a floor as well as a ceiling. `waits` is each reply's own wait and each name's `ms` each run's own
    time, not a statistic over them, so a window of a second over every chat answers when a person was texting rather
    than anything about many — and these are chats no developer was shown one at a time (`tex_lab_ledger` asks
    `/gateway/tex/lab-reach` per chat; this door asks only whether the caller is a developer). An hour of aggregate
    volume is what an operator has anyway; a second of it is a fact about somebody.
  */
  if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until || until - since > MAX_WINDOW_MS || until - since < MIN_WINDOW_MS) {
    return toolError(`${TEX_LAB_COUNTS_ACTION} takes since and until (ms), at least an hour and at most 31 days apart.`);
  }
  const nodes = namesOf(a.nodes);
  const steps = namesOf(a.steps ?? []);
  if (nodes === null || steps === null) return toolError(`${TEX_LAB_COUNTS_ACTION} takes nodes and steps as lists of step names.`);
  const token = typeof session?.accessToken === "string" ? session.accessToken : null;
  const opener = typeof door.ledgerOf === "function" ? door.ledgerOf : door.env ? (o) => ledgerFor(door.env, o) : null;
  if (token === null || opener === null || typeof door.controlPlane?.texLabAllChats !== "function") return toolError(REFUSED);
  let listed = null;
  try {
    listed = await door.controlPlane.texLabAllChats(token);
  } catch {
    listed = null;
  }
  if (listed === null || !Array.isArray(listed.owners)) return toolError(REFUSED);
  const owners = listed.owners.map(labLedgerOwner).filter((owner) => owner !== null);
  const read = [];
  let cut = listed.cut === true;
  let unread = 0;
  for (let at = 0; at < owners.length; at += AT_ONCE) {
    await Promise.all(
      owners.slice(at, at + AT_ONCE).map(async (owner) => {
        try {
          const ledger = sealedLedger(opener(owner));
          if (ledger === null || ledger === undefined || typeof ledger.read !== "function") return;
          const got = await entriesOf(ledger, labLedgerChatOf(owner), since, until);
          read.push(got.entries);
          if (got.cut) cut = true;
        } catch {
          // A chat that can't be read is counted as such, never named and never said why.
          unread += 1;
        }
      }),
    );
  }
  return ok({ value: { chats: read.length, cut, unread, ...countAll(read, nodes, steps) } });
}
