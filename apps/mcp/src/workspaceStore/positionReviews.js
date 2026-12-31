/**
 * Position reviews (SUPA-236, `@supa projects/organization-and-authority/position-approvals/brief.md`): a review
 * request addressed to positions, decided by whoever holds them when they decide.
 *
 * Every call reads the chart (seats from the position notes, `orgChart.js`, and the `links` in `ws_decisions` row `chart`) in the same object turn
 * as the write, so a handover, a vacancy or a revoked power takes effect on the next call with nothing to migrate:
 * - A requirement names a position (`pos-N` or its slug alias), a person (the person holding a human position when
 *   the review was asked; only they, or their assistant with the `personal` power, can meet it), or a pool (`any`).
 * - Each requirement is one Step 0 obligation (`obligations.js`, source `review`), owed by the position. A vacant
 *   position's is worked by its first held manager position. Only a verified decision or a withdrawal clears it.
 * - A vote is taken only from the live holder of the position named (a helper is its principal, so it is the same
 *   vote), or from an assistant under a named power: `routine` is one eligible vote of the assistant position's own in
 *   a pool, `personal` settles the person's own requirement. A reserved review takes no assistant at all.
 * - One principal is one vote per revision, whatever positions they hold. A retry with the same key returns the same
 *   receipt. A vote on an older revision is stale; a new revision reopens what was met and keeps every signature.
 * - The requester's holder may withdraw a review that is not decided: every open obligation clears with a `withdraw`
 *   receipt, signatures and holds stay, and later votes and revisions are stale.
 * - Holds named on the request are independent: approval never clears them.
 * - A request made under a policy (its `escalate_after`, read by the gateway) escalates: once a revision has waited that
 *   long, each unmet position or pool requirement is also worked by the nearest held human position above the one
 *   working it, who may decide it as that position. A personal sign-off never escalates, nothing is approved by
 *   waiting, and a new revision restarts the clock.
 * - A request may name what is reviewed: a note path (`note`) and, in it, a mail or comment thread id (`thread`). The
 *   store keeps the path and id, never the words; the gateway shows them only to a reader who can open the note.
 * Errors are bare codes (`access`, `stale`, `duplicate`, `reserved`, `not-eligible`, `bad-call`), checked access first
 * so a caller without it learns nothing about the review. The record keeps ids, names, revisions and times only.
 */
import { assistantsWithPower } from "../organization/assistantPowers.js";
import { orgChart } from "./orgChart.js";
import { obligations } from "./obligations.js";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_reviews (id TEXT PRIMARY KEY, version INTEGER NOT NULL, record TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_review_keys (review TEXT NOT NULL, key TEXT NOT NULL, by TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (review, key))",
];
export const REVIEW_OUTCOMES = Object.freeze(["approve", "changes", "decline"]);
const MAX_HOPS = 16;
const MAX_REQUIREMENTS = 16;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const named = (v) => typeof v === "string" && v.trim() !== "" && v.length <= 256;
const fail = (error) => ({ ok: false, error });
export const REVIEW_ID = /^rv-[A-Za-z0-9_-]{1,64}$/;
const THREAD_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
/** A workspace note path: relative, no empty, `.` or `..` part, at most 512 characters. */
const notePath = (v) => typeof v === "string" && v.length <= 512 && !v.includes("\\") && !v.split("/").some((part) => part === "" || part === "." || part === "..");

function readChart(sql) {
  const chart = orgChart(sql);
  return { ...chart, version: chart.version ?? 0 };
}

const seatOf = (chart, id) =>
  named(id) ? (chart.seats.find((s) => s.id === id) ?? chart.seats.find((s) => s.aliases?.includes(id)) ?? null) : null;

/**
 * The position that works what `id` owes: itself while held, else its first held manager. A position that is, or
 * sits under, one in `hold` (CONTEXT_ORG_CORE_HOLD, empty since 2026-12-16) keeps today's route: nobody else works
 * its vacancy.
 */
export function workerOf(chart, id, hold = []) {
  const first = seatOf(chart, id);
  const chain = [];
  for (let seat = first; seat && chain.length <= MAX_HOPS && !chain.includes(seat); seat = seat.parent ? seatOf(chart, seat.parent) : null) chain.push(seat);
  if (chain.some((seat) => [seat.id, ...(seat.aliases ?? [])].some((name) => hold.includes(name)))) return first?.actor ? first.id : null;
  return chain.find((seat) => seat.actor)?.id ?? null;
}

const chainFrom = (chart, first) => {
  const chain = [];
  for (let seat = first; seat && chain.length <= MAX_HOPS && !chain.includes(seat); seat = seat.parent ? seatOf(chart, seat.parent) : null) chain.push(seat);
  return chain;
};

/**
 * Where a requirement owed by `id` escalates when its review times out: the nearest held human position above the one
 * working it, skipping any held by `requester`'s holder, who never decides their own request. Null when none is held,
 * or when the route is in `hold` (which keeps today's route).
 */
export function escalationOf(chart, id, hold = [], requester = null) {
  const asker = seatOf(chart, requester)?.actor ?? null;
  const from = seatOf(chart, workerOf(chart, id, hold));
  if (!from) return null;
  if (chainFrom(chart, seatOf(chart, id)).some((seat) => [seat.id, ...(seat.aliases ?? [])].some((name) => hold.includes(name)))) return null;
  return chainFrom(chart, from).slice(1).find((seat) => seat.kind === "human" && seat.actor && seat.actor !== asker)?.id ?? null;
}

/** When a pending review's current revision escalates; null for one asked under no policy, or not pending. */
const escalatesAt = (d) => (d.status === "pending" && d.escalate ? d.pendingSince + d.escalate.afterMs : null);

/** The live assistant link through which one of `actors` acts for `seat` under `power`: `{assistant, person}`. */
function assistantFor(chart, actors, seat, power, now) {
  if (!seat || seat.kind !== "human" || !named(power)) return null;
  const found = assistantsWithPower(chart.seats, chart.links, seat.id, power, now).find((a) => actors.includes(a.actor));
  return found ? { assistant: found, person: seat.actor } : null;
}

const holds = (actors, seat) => Boolean(seat?.actor) && actors.includes(seat.actor);
const canAct = (chart, actors, seat, power, now) => holds(actors, seat) || Boolean(assistantFor(chart, actors, seat, power, now));
/** Who acted for `seat`, as a signature names them: its holder, or its assistant under `power`. */
function actingFor(chart, actors, seat, power, now) {
  if (holds(actors, seat)) return `${seat.actor} for ${seat.id}`;
  const link = assistantFor(chart, actors, seat, power, now);
  return link ? `${link.assistant.actor} for ${link.person}, under ${power}` : null;
}

export function positionReviews(sql, { hold = [] } = {}) {
  const worker = (chart, id) => workerOf(chart, id, hold);
  /** Where an unmet requirement has escalated by `at`, or null. A personal sign-off never does. */
  const escalated = (chart, d, r, at) => {
    const due = escalatesAt(d);
    return due !== null && at >= due && !r.met && !r.person ? escalationOf(chart, r.position, hold, d.requester) : null;
  };
  for (const statement of SCHEMA) sql.exec(statement);
  const owed = obligations(sql);
  const read = (id) => {
    const row = all(sql.exec("SELECT version, record FROM ws_reviews WHERE id = ?", id))[0];
    return row ? { version: row.version, record: JSON.parse(row.record) } : null;
  };
  const save = (id, version, record) =>
    version === 0
      ? sql.exec("INSERT INTO ws_reviews (id, version, record) VALUES (?, 1, ?)", id, JSON.stringify(record))
      : sql.exec("UPDATE ws_reviews SET version = version + 1, record = ? WHERE id = ? AND version = ?", JSON.stringify(record), id, version);
  const thread = (i) => `req-${i}`;
  const openObligation = (review, i, position, at) =>
    owed.open({ source: "review", noteId: review, thread: thread(i), position, owedBy: position, at });
  const clear = (review, i, position, kind, at) =>
    owed.receipt({ source: "review", noteId: review, thread: thread(i), by: position, kind, at });

  function request({ actors, as, id, topic, revision, require, holds: heldBy = [], reserved = false, policy = null, escalateAfterMs = null, note = null, thread: about = null, at }) {
    const chart = readChart(sql);
    const seat = seatOf(chart, as);
    if (!Array.isArray(actors) || !canAct(chart, actors, seat, "obligations", at)) return fail("access");
    if (!REVIEW_ID.test(id ?? "") || !named(topic) || !Number.isSafeInteger(revision) || revision < 1) return fail("bad-call");
    if (!Array.isArray(require) || !require.length || require.length > MAX_REQUIREMENTS) return fail("bad-call");
    if (!Array.isArray(heldBy) || !heldBy.every(named)) return fail("bad-call");
    if ((policy === null) !== (escalateAfterMs === null)) return fail("bad-call");
    if (policy !== null && (!named(policy) || !Number.isSafeInteger(escalateAfterMs) || escalateAfterMs < 1)) return fail("bad-call");
    if ((note !== null && !notePath(note)) || (about !== null && (note === null || !THREAD_ID.test(about)))) return fail("bad-call");
    if (read(id)) return fail("duplicate");
    const requirements = [];
    for (const r of require) {
      if (r?.position) {
        const p = seatOf(chart, r.position);
        if (!p) return fail("bad-call");
        requirements.push({ position: p.id, met: null });
      } else if (r?.person) {
        // Named by the human position they hold: the requirement is theirs, wherever they sit later.
        const p = seatOf(chart, r.person);
        if (!p || p.kind !== "human" || !p.actor) return fail("bad-call");
        requirements.push({ person: p.actor, position: p.id, met: null });
      } else if (Array.isArray(r?.any) && r.any.length) {
        const pool = r.any.map((x) => seatOf(chart, x)?.id);
        if (pool.some((x) => !x)) return fail("bad-call");
        requirements.push({ any: [...new Set(pool)], position: pool[0], met: null });
      } else return fail("bad-call");
    }
    const record = {
      topic, revision, requester: seat.id, reserved: reserved === true, holds: [...new Set(heldBy)],
      status: "pending", requirements, signatures: [], changes: 0, openedAt: at, pendingSince: at,
      ...(policy !== null ? { escalate: { policy, afterMs: escalateAfterMs } } : {}),
      ...(note !== null ? { note, ...(about !== null ? { thread: about } : {}) } : {}),
    };
    save(id, 0, record);
    const refs = requirements.map((r, i) => openObligation(id, i, r.position, at));
    return { ok: true, id, version: 1, owed: requirements.map((r) => worker(chart, r.position)), refs, ...(policy !== null ? { escalatesAt: at + escalateAfterMs } : {}) };
  }

  function vote({ actors, as, under = null, id, revision, outcome, key = null, at }) {
    if (!Array.isArray(actors) || !actors.length) return fail("access");
    const by = [...actors].sort().join(",");
    if (key !== null) {
      const kept = all(sql.exec("SELECT by, result FROM ws_review_keys WHERE review = ? AND key = ?", id, key))[0];
      if (kept) return kept.by === by ? JSON.parse(kept.result) : fail("duplicate");
    }
    const current = read(id);
    if (!current) return fail("stale");
    const chart = readChart(sql);
    const seat = seatOf(chart, as);
    // Access first, so a caller without it learns nothing about the review, not even that it changed.
    const link = under === null ? null : assistantFor(chart, actors, seat, under, at);
    if (under === null ? !holds(actors, seat) : !link) return fail("access");
    const d = current.record;
    if (d.reserved && link) return fail("reserved");
    if (revision !== d.revision || d.status !== "pending") return fail("stale");
    if (!REVIEW_OUTCOMES.includes(outcome)) return fail("bad-call");
    const actor = link ? link.assistant.actor : seat.actor;
    const voter = under === "personal" ? link.person : actor;
    const pick = under === "routine" ? link.assistant.id : seat.id;
    const fits = (r) => {
      if (r.met) return false;
      if (under === "personal") return r.person === link.person;
      if (r.any) return r.any.includes(pick);
      if (link) return false;
      return r.person ? r.person === voter : worker(chart, r.position) === seat.id;
    };
    // Once due, the escalation position may decide a requirement as itself, never through an assistant.
    const lifted = (r) => !link && escalated(chart, d, r, at) === seat.id;
    let index = d.requirements.findIndex(fits);
    let via = null;
    if (index < 0 && (index = d.requirements.findIndex(lifted)) >= 0) via = "escalation";
    if (index < 0) return fail("not-eligible");
    if (d.signatures.some((g) => g.voter === voter && g.revision === d.revision)) return fail("duplicate");
    const signer = link ? `${actor} for ${link.person}, under ${under}` : `${actor} for ${seat.id}`;
    const receipt = `rc-${id}-${d.signatures.length + 1}`;
    d.signatures.push({ voter, signer, position: seat.id, under, revision: d.revision, outcome, at, receipt, ...(via ? { via } : {}) });
    if (outcome === "approve") {
      d.requirements[index].met = signer;
      clear(id, index, d.requirements[index].position, "decide", at);
      if (d.requirements.every((r) => r.met)) d.status = "approved";
    } else {
      // Changes go back to the requester in the same review; a decline ends it. Either way nothing else is owed.
      d.status = outcome === "changes" ? "changes-requested" : "declined";
      d.requirements.forEach((r, i) => r.met || clear(id, i, r.position, "decide", at));
      if (outcome === "changes") {
        d.changes += 1;
        owed.open({ source: "review", noteId: id, thread: `changes-${d.changes}`, position: d.requester, owedBy: d.requester, at });
      }
    }
    save(id, current.version, d);
    const result = { ok: true, id, status: d.status, holds: d.holds, receipt };
    if (key !== null) sql.exec("INSERT INTO ws_review_keys (review, key, by, result) VALUES (?, ?, ?, ?)", id, key, by, JSON.stringify(result));
    return result;
  }

  /** A new revision, by the requester's holder: what was met reopens and every signature stays as it was. */
  function revise({ actors, id, revision, at }) {
    const current = read(id);
    if (!current) return fail("stale");
    const chart = readChart(sql);
    const d = current.record;
    if (!canAct(chart, actors ?? [], seatOf(chart, d.requester), "obligations", at)) return fail("access");
    if (!Number.isSafeInteger(revision) || revision <= d.revision || ["approved", "declined", "withdrawn"].includes(d.status)) return fail("stale");
    let reopened = 0;
    d.requirements.forEach((r, i) => {
      if (r.met) reopened++;
      r.met = null;
      openObligation(id, i, r.position, at);
    });
    for (let n = 1; n <= d.changes; n++)
      owed.receipt({ source: "review", noteId: id, thread: `changes-${n}`, by: d.requester, kind: "decide", at });
    Object.assign(d, { revision, status: "pending", pendingSince: at });
    save(id, current.version, d);
    return { ok: true, id, revision, reopened };
  }

  /**
   * The requester's holder (or its assistant under `obligations`) withdraws a review not yet decided: every open
   * obligation clears with a `withdraw` receipt and nothing else changes. A repeat by the requester returns the same.
   */
  function withdraw({ actors, id, at }) {
    const current = read(id);
    if (!current) return fail("stale");
    const chart = readChart(sql);
    const d = current.record;
    const signer = actingFor(chart, actors ?? [], seatOf(chart, d.requester), "obligations", at);
    if (!signer) return fail("access");
    const result = { ok: true, id, status: "withdrawn", holds: d.holds };
    if (d.status === "withdrawn") return result;
    if (["approved", "declined"].includes(d.status)) return fail("stale");
    d.requirements.forEach((r, i) => r.met || clear(id, i, r.position, "withdraw", at));
    for (let n = 1; n <= d.changes; n++)
      owed.receipt({ source: "review", noteId: id, thread: `changes-${n}`, by: d.requester, kind: "withdraw", at });
    Object.assign(d, { status: "withdrawn", withdrawn: { signer, at } });
    save(id, current.version, d);
    return result;
  }

  /** The review as its record holds it, for someone who may act for the requester or a required position. */
  function view({ actors, id, at }) {
    const current = read(id);
    if (!current) return fail("stale");
    const chart = readChart(sql);
    const d = current.record;
    const involved = [d.requester, ...d.requirements.flatMap((r) => [worker(chart, r.position), ...(r.any ?? []), escalated(chart, d, r, at)])].filter(Boolean);
    const mine = involved.some((p) => canAct(chart, actors ?? [], seatOf(chart, p), "obligations", at));
    if (!mine) return fail("access");
    return {
      ok: true, id, version: current.version, topic: d.topic, status: d.status, revision: d.revision, holds: d.holds,
      reserved: d.reserved, met: d.requirements.filter((r) => r.met).length,
      owed: d.status === "withdrawn" ? [] : d.requirements.filter((r) => !r.met).map((r) => worker(chart, r.position)),
      signers: d.signatures.map((g) => g.signer),
      ...(d.withdrawn ? { withdrawn: d.withdrawn.signer } : {}),
      ...(d.note ? { note: d.note, ...(d.thread ? { thread: d.thread } : {}) } : {}),
      ...(d.escalate
        ? { policy: d.escalate.policy, escalatesAt: escalatesAt(d), escalated: d.requirements.map((r) => escalated(chart, d, r, at)).filter(Boolean) }
        : {}),
    };
  }

  /** The open reviews a position works now, for its live holder or its assistant. */
  function inbox({ actors, as, at }) {
    const chart = readChart(sql);
    const seat = seatOf(chart, as);
    if (!seat || !(canAct(chart, actors ?? [], seat, "mail", at) || canAct(chart, actors ?? [], seat, "obligations", at))) return fail("access");
    const rows = all(sql.exec("SELECT id, note_id, thread, owed_by FROM ws_obligations WHERE source = 'review' AND receipt IS NULL ORDER BY opened_at, id"));
    const items = [];
    for (const o of rows) {
      const d = read(o.note_id)?.record ?? null;
      if (worker(chart, o.owed_by) === seat.id) {
        items.push({ ref: o.id, review: o.note_id, topic: d?.topic ?? null });
        continue;
      }
      // A timed-out requirement also sits with the position it escalated to.
      const index = /^req-(\d+)$/.exec(o.thread)?.[1];
      const r = d && index !== undefined ? d.requirements[Number(index)] : null;
      if (r && escalated(chart, d, r, at) === seat.id) items.push({ ref: o.id, review: o.note_id, topic: d.topic, escalated: true });
    }
    return { ok: true, count: items.length, topics: items.map((i) => i.topic), refs: items.map((i) => i.ref), items };
  }

  return { request, vote, revise, withdraw, view, inbox, read };
}

/** The object call the gateway makes (`ws.reviews`, `api.js` `positionReview`); the gateway names the acting principals. */
export const REVIEW_OP = "ws.reviews";
const CALLS = new Set(["request", "vote", "revise", "withdraw", "view", "inbox"]);
export function serveReviewCall(sql, { call, actors, ...fields }, { hold = [] } = {}) {
  if (!sql || !CALLS.has(call) || !Array.isArray(actors) || !actors.length || !actors.every(named)) return { ok: false, error: "bad-call" };
  if (fields.id !== undefined && !REVIEW_ID.test(fields.id)) return { ok: false, error: "bad-call" };
  const reviews = positionReviews(sql, { hold });
  const at = Date.now();
  const { as, id, topic, revision, require, holds: heldBy, reserved, policy = null, escalateAfterMs = null, under = null, outcome, key = null, note = null, thread = null } = fields;
  if (call === "request") return reviews.request({ actors, as, id, topic, revision, require, holds: heldBy, reserved, policy, escalateAfterMs, note, thread, at });
  if (call === "vote") return reviews.vote({ actors, as, under, id, revision, outcome, key, at });
  if (call === "revise") return reviews.revise({ actors, id, revision, at });
  if (call === "withdraw") return reviews.withdraw({ actors, id, at });
  if (call === "view") return reviews.view({ actors, id, at });
  return reviews.inbox({ actors, as, at });
}
