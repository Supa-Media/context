// The SUPA-236 acceptance adapter over the real workspace store: the fixture's seed becomes an org chart: seats as
// position notes would give them, assistant powers as Acts-for links in `ws_decisions`, and every step goes through
// `workspaceStore/positionReviews.js` and the Step 0 obligations in the same SQL, as the workspace object runs them.
// Only the fixture's names are mapped here: a helper acts as its principal (as a served bot binding does), and a
// person is named by the human position they hold. Nothing here decides a rule.
import { DatabaseSync } from "node:sqlite";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { replaceChart, seedChart } from "./orgSeats.mjs";
import { obligations } from "../src/workspaceStore/obligations.js";
import { positionReviews } from "../src/workspaceStore/positionReviews.js";

export function sqlite() {
  const db = new DatabaseSync(":memory:");
  return { exec: (q, ...args) => { const rows = db.prepare(q).all(...args); return { toArray: () => rows }; } };
}

function chartOf(seed, positions) {
  const kind = (holder, id) => seed.actors[holder]?.kind ?? (positions.find((p) => p.id === id)?.kind ?? "bot");
  const mailSeats = positions.map((p) => ({
    id: p.id, kind: kind(p.holder, p.id), actor: p.holder ?? null, parent: p.manager ?? null, areas: [],
    path: `organization/positions/${p.id}/about.md`, ...(p.aliases?.length ? { aliases: p.aliases } : {}),
  }));
  const links = (seed.powers ?? []).map((l) => {
    const to = positions.find((p) => p.holder === l.person && seed.actors[l.person]?.kind === "human").id;
    return { from: l.assistant, to, powers: l.powers, ...(l.limit ? { positions: l.limit } : {}), grantedBy: to, expiresAt: null };
  });
  return { mailSeats, links };
}

export function createStoreAdapter() {
  return {
    create(seed) {
      const sql = sqlite();
      const ledger = workspaceDecisionLedger(sql);
      // A vacant seat keeps the kind its last holder gave it, so the chart's kinds never change on a handover.
      const positions = seed.positions.map((p) => ({ ...p, kind: seed.actors[p.holder]?.kind ?? "bot" }));
      if (!seedChart(sql, chartOf(seed, positions)).ok) throw new Error("chart not saved");
      return { sql, ledger, seed, positions, reviews: positionReviews(sql), owed: obligations(sql), clock: 1_800_000_000_000 };
    },
    apply(w, step) {
      const at = ++w.clock;
      const actors = step.actor ? [w.seed.helpers?.[step.actor] ?? step.actor] : [];
      const id = (d) => `rv-${d}`;
      const byName = (name) => w.positions.find((p) => p.holder === name && w.seed.actors[name]?.kind === "human")?.id ?? name;
      const unwrap = (r) => (r.id ? { ...r, id: undefined } : r);
      switch (step.op) {
        case "request":
          return w.reviews.request({
            actors, as: step.as, id: id(step.decision), topic: step.topic, revision: step.revision, holds: step.holds,
            reserved: step.reserved, at, require: step.require.map((r) => (r.person ? { person: byName(r.person) } : r)),
          });
        case "vote":
          return unwrap(w.reviews.vote({ actors, as: step.as, under: step.under ?? null, id: id(step.decision), revision: step.revision, outcome: step.outcome, key: step.key ?? null, at }));
        case "reply": {
          // A thread reply on a review is an ordinary receipt attempt; the store clears nothing with it.
          const o = w.owed.get(step.ref);
          if (!o) return { ok: false, error: "stale" };
          const cleared = w.owed.receipt({ source: "review", noteId: o.note_id, thread: o.thread, by: o.owed_by, kind: "reply", at });
          return cleared.length ? { ok: true, settled: cleared } : { ok: false, error: "not-eligible" };
        }
        case "comment": {
          // A comment that says "approved": every receipt kind but a decision is tried on the review, and no vote lands.
          const before = w.reviews.read(id(step.decision)).record.signatures.length;
          if (!w.reviews.view({ actors, id: id(step.decision), at }).ok) return { ok: false, error: "access" };
          for (const kind of ["reply", "resolve", "close"])
            for (const o of w.owed.openFor(step.as)) w.owed.receipt({ source: "review", noteId: o.note_id, thread: o.thread, by: step.as, kind, at });
          return { ok: true, votesCast: w.reviews.read(id(step.decision)).record.signatures.length - before };
        }
        case "reassign": {
          w.positions = w.positions.map((p) => (p.id === step.position ? { ...p, holder: step.holder ?? null } : p));
          const current = w.ledger.read("chart").decision;
          return { ok: replaceChart(w.sql, current.version, chartOf(w.seed, w.positions)).ok };
        }
        case "inbox":
          return w.reviews.inbox({ actors, as: step.as, at });
        case "revise": {
          // The requester's holder posts the new revision.
          const requester = w.reviews.read(id(step.decision)).record.requester;
          const holder = w.positions.find((p) => p.id === requester)?.holder;
          return w.reviews.revise({ actors: [holder], id: id(step.decision), revision: step.revision, at });
        }
        case "decision": {
          // The fixture's check read: the record itself (the MCP read goes through `view`, which checks access).
          const d = w.reviews.read(id(step.decision)).record;
          return { ok: true, status: d.status, revision: d.revision, holds: d.holds, met: d.requirements.filter((r) => r.met).length, signers: d.signatures.map((g) => g.signer) };
        }
        default:
          throw new Error(`op ${step.op} is not SUPA-236's`);
      }
    },
  };
}
