// A reference model of the SUPA-228 Step 0 shared core as SUPA-234 (position messaging), SUPA-236 (position
// approvals) and SUPA-235 (position memory) use it. It is not gateway code and nothing imports it but the acceptance
// test: it exists so the fixtures in `test/fixtures/org-core/` are executable today, before the features are built,
// and so the harness that checks them is itself proven (each `bugs` switch below breaks one rule, and the acceptance
// test asserts the fixtures catch it). The build writes an adapter with the same `create`/`apply` shape over the real
// workspace store; the fixtures must then pass against it unchanged.
//
// The rules it holds, from `projects/organization-and-authority/brief.md` "Step 0 shared core":
//   - positions are `pos-N`; a live slug (`cto`) is an alias, so `role:cto` and `role:pos-17` reach one holder;
//   - one obligation object for an ask and a review request; only its receipt clears it, and a retry returns the same
//     receipt;
//   - Executive assistant positions act for a person under named powers (`mail`, `obligations`, `routine`,
//     `personal`), each limited to some of the person's positions; reserved calls never go to an assistant;
//   - a vacant position's work goes to its manager position; a former holder loses access at once.
// Errors are bare codes ("access", "stale", "duplicate", "reserved", "wrong-place", "not-eligible") and never name a
// thread, topic or position the caller cannot see.

const num = (id) => Number(id.slice(4));

export function createReference({ bugs = [] } = {}) {
  const bug = new Set(bugs);
  return {
    create(seed) {
      const positions = new Map(seed.positions.map((p) => [p.id, { aliases: [], holder: null, manager: null, ...p }]));
      const w = {
        positions,
        actors: seed.actors ?? {},
        helpers: seed.helpers ?? {},
        powers: seed.powers ?? [],
        threads: new Map(),
        obligations: new Map(),
        refs: new Map(),
        keys: new Map(),
        decisions: new Map(),
        lessons: [],
        next: 1,
      };
      for (const l of seed.legacy ?? []) {
        const thread = { id: l.thread, note: l.note, topic: l.topic, lines: [] };
        w.threads.set(l.note + "#" + l.thread, thread);
        obligation(w, { owedBy: l.owedBy, from: l.from, thread, topic: l.topic, ref: l.ref });
      }
      return w;
    },
    apply(w, step) {
      if (step.key && w.keys.has(step.key)) return w.keys.get(step.key);
      const result = OPS[step.op](w, step, bug);
      if (step.key && result.ok) w.keys.set(step.key, result);
      return result;
    },
  };
}

function resolve(w, to) {
  const name = String(to ?? "").replace(/^role:/, "");
  if (w.positions.has(name)) return w.positions.get(name);
  for (const p of w.positions.values()) if (p.aliases.includes(name)) return p;
  return null;
}

function principal(w, actor) {
  return w.helpers[actor] ?? actor;
}

// The assistant link through which `actor` may act for position `as` under `power`, or null.
function assistantLink(w, actor, as, power) {
  const target = w.positions.get(as);
  if (!target?.holder || !power) return null;
  return (
    w.powers.find(
      (l) =>
        w.positions.get(l.assistant)?.holder === principal(w, actor) &&
        l.person === target.holder &&
        l.powers.includes(power) &&
        (!l.limit || l.limit.includes(as)),
    ) ?? null
  );
}

function holds(w, actor, as) {
  return w.positions.get(as)?.holder === principal(w, actor);
}

function canAct(w, actor, as, power) {
  return holds(w, actor, as) || Boolean(assistantLink(w, actor, as, power));
}

// Who works an obligation owed by `pos`: the position itself, or its manager when vacant.
function owner(w, pos) {
  const p = w.positions.get(pos);
  return p.holder || !p.manager ? pos : owner(w, p.manager);
}

function wakes(w, pos, bug) {
  const p = w.positions.get(owner(w, pos));
  if (!p.holder) return [];
  if (w.actors[p.holder]?.kind !== "human") return [p.holder];
  // A person with no `mail` assistant: the nearest manager's assistant (Step 0 default, Supa-Media/context #853).
  for (let m = p; m; m = m.manager && !bug.has("noManagerFallback") ? w.positions.get(m.manager) : null) {
    const link = w.powers.find((l) => l.person === m.holder && l.powers.includes("mail") && (!l.limit || l.limit.includes(m.id)));
    if (link) return [w.positions.get(link.assistant).holder].filter(Boolean);
  }
  return [];
}

function obligation(w, { owedBy, from, thread, topic, ref, decision }) {
  const id = "ob-" + w.next++;
  const o = { id, owedBy, from, thread, topic, decision, open: true, receipt: null };
  w.obligations.set(id, o);
  const r = ref ?? "r_" + w.next++;
  w.refs.set(r, id);
  o.ref = r;
  return o;
}

function conversation(a, b) {
  const [x, y] = [a, b].sort((p, q) => num(p) - num(q));
  return `inbox/mail/direct/${x}--${y}.md`;
}

function visibleTo(w, actor, as, o) {
  return o.open && owner(w, o.owedBy) === as && canAct(w, actor, as, o.decision ? "obligations" : "mail");
}

const OPS = {
  send(w, s, bug = new Set()) {
    const to = resolve(w, s.to);
    if (!to || !canAct(w, s.actor, s.as, "mail")) return { ok: false, error: "access" };
    const note = conversation(s.as, to.id);
    const thread = { id: "t_" + w.next++, note, topic: s.topic, lines: [s.text] };
    w.threads.set(note + "#" + thread.id, thread);
    const out = { ok: true, conversation: note, thread: thread.id, wakes: s.ask ? wakes(w, to.id, bug) : [] };
    if (s.ask) {
      const o = obligation(w, { owedBy: to.id, from: s.as, thread, topic: s.topic });
      Object.assign(out, { ref: o.ref, owedBy: owner(w, to.id) });
    }
    return out;
  },
  reply(w, s, bug) {
    if (!canAct(w, s.actor, s.as, "mail")) return { ok: false, error: "access" };
    if (!s.ref) {
      // No reference: a new topic that settles nothing, with the authorized candidates offered.
      const to = resolve(w, s.to);
      if (!to) return { ok: false, error: "access" };
      const candidates = [...w.obligations.values()].filter((o) => visibleTo(w, s.actor, s.as, o) && o.from === to.id);
      if (bug.has("mergeBySubject")) {
        const same = candidates.find((o) => o.topic === s.topic);
        if (same) return settle(w, s, same);
      }
      const sent = OPS.send(w, { ...s, ask: false });
      return { ...sent, settled: [], candidates: candidates.map((o) => o.topic) };
    }
    const o = w.obligations.get(w.refs.get(s.ref));
    if (!o || (!bug.has("skipRefCheck") && !visibleTo(w, s.actor, s.as, o))) return { ok: false, error: "stale" };
    // A review is cleared only by a verified decision: a reply saying "approved" casts nothing.
    if (o.decision) return { ok: false, error: "not-eligible" };
    return settle(w, s, o);
  },
  inbox(w, s) {
    if (!canAct(w, s.actor, s.as, "mail") && !canAct(w, s.actor, s.as, "obligations")) return { ok: false, error: "access" };
    const items = [...w.obligations.values()].filter((o) => o.open && owner(w, o.owedBy) === s.as);
    return { ok: true, count: items.length, topics: items.map((o) => o.topic), refs: items.map((o) => o.ref) };
  },
  reassign(w, s) {
    w.positions.get(s.position).holder = s.holder ?? null;
    return { ok: true };
  },
  request(w, s) {
    if (!canAct(w, s.actor, s.as, "obligations")) return { ok: false, error: "access" };
    const d = { id: s.decision, revision: s.revision, requester: s.as, reserved: Boolean(s.reserved), holds: [...(s.holds ?? [])] };
    d.requirements = s.require.map((r) => ({ ...r, met: null }));
    d.signatures = [];
    d.status = "pending";
    w.decisions.set(d.id, d);
    const owed = [];
    const refs = [];
    for (const r of d.requirements) {
      // A person requirement is owed by the position they hold; a pool, by its first eligible position.
      const pos = r.position ?? (r.person ? [...w.positions.values()].find((p) => p.holder === r.person)?.id : r.any[0]);
      const o = obligation(w, { owedBy: pos, from: s.as, topic: s.topic, decision: d.id });
      r.obligation = o.id;
      owed.push(owner(w, pos));
      refs.push(o.ref);
    }
    return { ok: true, owed, refs };
  },
  vote(w, s, bug) {
    const d = w.decisions.get(s.decision);
    if (!d) return { ok: false, error: "stale" };
    // Access before anything about the decision, so a caller without it learns nothing (not even a new revision).
    const link = s.under ? assistantLink(w, s.actor, s.as, s.under) : null;
    if (s.under ? !link : !bug.has("skipHolderCheck") && !holds(w, s.actor, s.as)) return { ok: false, error: "access" };
    if (d.reserved && s.under) return { ok: false, error: "reserved" };
    if (s.revision !== d.revision) return { ok: false, error: "stale" };
    // A personal ruling is the person's own; any other vote is its holder's, and a helper votes as its principal.
    const voter = s.under === "personal" ? link.person : principal(w, s.actor);
    // `routine` makes the assistant position one eligible vote of its own; it never stands in for a named position.
    const seat = s.under === "routine" ? link.assistant : s.as;
    const fits = (r) => {
      if (r.met) return false;
      if (s.under === "personal") return r.person === link.person;
      if (r.any) return r.any.includes(seat);
      if (s.under) return false;
      return r.person ? r.person === voter : owner(w, r.position) === s.as;
    };
    const req = d.requirements.find(fits);
    if (!req) return { ok: false, error: "not-eligible" };
    if (!bug.has("countTwice") && d.signatures.some((g) => g.voter === voter && g.revision === d.revision)) {
      return { ok: false, error: "duplicate" };
    }
    const signer = link ? `${principal(w, s.actor)} for ${link.person}, under ${s.under}` : `${voter} for ${s.as}`;
    d.signatures.push({ voter, signer, revision: d.revision, outcome: s.outcome });
    if (s.outcome === "changes") {
      d.status = "changes-requested";
      obligation(w, { owedBy: d.requester, from: s.as, topic: "changes", decision: d.id });
      return { ok: true, status: d.status, receipt: "rc-" + w.next++ };
    }
    req.met = signer;
    w.obligations.get(req.obligation).open = false;
    if (d.requirements.every((r) => r.met)) d.status = "approved";
    return { ok: true, status: d.status, holds: d.holds, receipt: "rc-" + w.next++ };
  },
  comment(w, s) {
    if (!canAct(w, s.actor, s.as, "obligations")) return { ok: false, error: "access" };
    return { ok: true, votesCast: 0 };
  },
  revise(w, s) {
    const d = w.decisions.get(s.decision);
    d.revision = s.revision;
    let reopened = 0;
    for (const r of d.requirements) {
      if (!r.met) continue;
      r.met = null;
      reopened++;
      const o = w.obligations.get(r.obligation);
      o.open = true;
    }
    d.status = "pending";
    return { ok: true, reopened };
  },
  // A read for the fixtures' checks only: the real record is read through project_authority, which checks access.
  decision(w, s) {
    const d = w.decisions.get(s.decision);
    return {
      ok: true,
      status: d.status,
      revision: d.revision,
      holds: d.holds,
      met: d.requirements.filter((r) => r.met).length,
      signers: d.signatures.map((g) => g.signer),
    };
  },
  saveLesson(w, s) {
    if (s.path?.startsWith("bots/")) return { ok: false, error: "wrong-place" };
    const link = assistantLink(w, s.actor, s.as, s.under);
    if (!holds(w, s.actor, s.as) && !link) return { ok: false, error: "access" };
    const author = link ? `${principal(w, s.actor)} for ${link.person}, under ${s.under}` : `${principal(w, s.actor)} for ${s.as}`;
    w.lessons.push({ position: s.as, text: s.text, author });
    return { ok: true, author };
  },
  search(w, s, bug) {
    if (!canAct(w, s.actor, s.as, s.under)) return { ok: false, error: "access" };
    const hits = w.lessons.filter((l) => (bug.has("leakAcrossPositions") || l.position === s.as) && l.text.includes(s.query));
    return { ok: true, count: hits.length, authors: hits.map((l) => l.author) };
  },
};

function settle(w, s, o) {
  if (!o.open) return { ok: false, error: "stale" };
  o.open = false;
  o.receipt = "rc-" + w.next++;
  o.thread.lines.push(s.text);
  const link = holds(w, s.actor, s.as) ? null : assistantLink(w, s.actor, s.as, "mail");
  const signer = link ? `${principal(w, s.actor)} for ${link.person}, under mail` : `${principal(w, s.actor)} for ${s.as}`;
  return { ok: true, note: o.thread.note, thread: o.thread.id, settled: [o.topic], receipt: o.receipt, signer };
}
