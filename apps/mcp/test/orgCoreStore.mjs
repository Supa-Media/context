// The SUPA-234 acceptance adapter over the real workspace store: the same `create`/`apply` shape as
// `orgCoreReference.mjs`, but every step runs the gateway's own code over SQLite (node:sqlite, as the workspace object's
// SQL): the org chart (seats as the position notes would give them, grants in `ws_decisions`), mail lines appended with `mail.cjs`, the mail watch
// (`botMail.js` → `positionMail.js` `indexPositionLine`), Step 0 obligations and receipts (`obligations.js`) and the
// position conversations and references (`positionConversations.js`). Nothing here decides an outcome: it translates
// the fixture's names (display names, fixed legacy references and thread names) to and from the store's.
//
// Translation only:
//   - actors are mail names, lowercased; a person is `@name`. Results map them back ("quill for @lee" → "Quill for Lee");
//   - a legacy ask is seeded as a real line in its original note; the fixture's fixed `ref`/`thread` name the real ones;
//   - `wakes` is who the watch woke, plus the sender when the ask is routed to the sender itself (its own vacancy):
//     the store wakes nobody then because the sender is the one already at work.
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { replaceChart, seedChart } from "./orgSeats.mjs";
import { chart, seatOf } from "../src/workspaceStore/positionMail.js";
import {
  actsAs,
  answerable,
  candidatesFrom,
  conversationPath,
  positionInbox,
  settleRef,
  workedBy,
} from "../src/workspaceStore/positionConversations.js";

const ROUTING = { hold: [] };
const BASE = Date.parse("2026-12-16T09:00:00.000Z");

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const result = db.prepare(q).all(...args);
      return { toArray: () => result };
    },
  };
}

export function createStoreAdapter() {
  return { create, apply };
}

function create(seed) {
  const sql = sqlite();
  const ledger = workspaceDecisionLedger(sql);
  const mailOf = (actor) => (actor == null ? null : seed.actors?.[actor]?.kind === "human" ? "@" + actor.toLowerCase() : actor.toLowerCase());
  const display = new Map(Object.keys(seed.actors ?? {}).map((a) => [mailOf(a), a]));
  const holders = new Map(seed.positions.map((p) => [p.id, p.holder ?? null]));
  const seats = () =>
    seed.positions.map((p) => {
      const holder = holders.get(p.id);
      return {
        id: p.id,
        aliases: p.aliases ?? [],
        kind: holder && seed.actors?.[holder]?.kind === "human" ? "human" : "bot",
        actor: mailOf(holder),
        parent: p.manager ?? null,
        areas: [],
        path: `organization/positions/${p.id}.md`,
      };
    });
  const links = () =>
    (seed.powers ?? []).map((l) => {
      const personPos = l.limit?.[0] ?? seed.positions.find((p) => holders.get(p.id) === l.person)?.id;
      return { from: l.assistant, to: personPos, areas: [], actions: [], exclusions: [], expiresAt: null, powers: l.powers, ...(l.limit ? { positions: l.limit } : {}), grantedBy: personPos };
    });
  let version = 0;
  const publish = () => {
    const data = { mailSeats: seats(), links: links() };
    const result = version ? replaceChart(sql, version, data) : seedChart(sql, data);
    if (!result.ok) throw new Error("chart refused: " + JSON.stringify(result));
    version += 1;
  };
  publish();

  const notes = new Map(); // path → {id, text}
  const byId = new Map();
  const note = (path) => {
    if (!notes.has(path)) {
      const id = "n" + (notes.size + 1);
      notes.set(path, { id, text: `# ${path}\n` });
      byId.set(id, path);
    }
    return notes.get(path);
  };
  const bots = {
    cardOfMail: (name) => (display.has(name) && !name.startsWith("@") ? { props: { belongs_to: "@org" } } : null),
    mailOf: (v) => v,
  };
  const rows = { byNoteId: (id) => (byId.has(id) ? { path: byId.get(id), noteId: id } : null), byPath: (path) => notes.get(path) ? { noteId: notes.get(path).id } : null };
  let clock = BASE;
  const now = () => clock;
  const inbox = botInbox(sql, { rows, directory: () => bots, orgCore: () => ROUTING, now });
  let told = [];
  const watch = botMailWatch(sql, {
    rows,
    objects: { get: (key) => { const path = byId.get(key.slice(6, -3)); return path ? { body: new TextEncoder().encode(notes.get(path).text) } : null; } },
    facts: { props: () => ({ props: [] }) },
    tell: (m) => told.push(m.bot),
    defer: () => {},
    orgCore: () => ROUTING,
    routines: { inbox, bots, budget: () => null },
    now,
  });

  function write(path, entry) {
    clock += 1000;
    const at = new Date(clock).toISOString();
    const n = note(path);
    const outcome = mail.appendMail(n.text, { ...entry, at });
    if (outcome.error) throw new Error(outcome.error);
    for (const c of outcome.changes) n.text = n.text.slice(0, c.from) + c.insert + n.text.slice(c.to);
    told = [];
    watch.noted(`notes/${n.id}.md`, { created: false, changed: true });
    watch.drain();
    const line = mail.parseMail(n.text).events.find((e) => e.kind === "mail" && e.at === at);
    return { at, line, noteId: n.id, told };
  }
  const topicOf = (noteId, thread) => {
    const events = mail.parseMail(notes.get(byId.get(noteId)).text).events;
    return events.find((e) => e.kind === "mail" && e.thread === thread && e.replyTo === null)?.topic ?? null;
  };
  const openerAt = (noteId, thread) =>
    mail.parseMail(notes.get(byId.get(noteId)).text).events.find((e) => e.kind === "mail" && e.thread === thread && e.replyTo === null)?.at;
  const refOf = (noteId, thread, position) =>
    sql.exec("SELECT ref FROM ws_mail_refs WHERE note_id = ? AND thread = ? AND position = ?", noteId, thread, position).toArray()[0]?.ref;

  const w = { sql, bots, mailOf, display, holders, publish, write, topicOf, openerAt, refOf, now, pathById: (id) => byId.get(id), aliases: new Map(), threadNames: new Map() };
  for (const l of seed.legacy ?? []) {
    const from = mailOf(holders.get(l.from));
    const sent = write(l.note, { from, to: "role:" + l.owedBy, mailKind: "ask", text: `[topic: ${l.topic}] ${l.topic}` });
    w.aliases.set(l.ref, refOf(sent.noteId, sent.line.thread, l.owedBy));
    w.threadNames.set(sent.line.thread, l.thread);
  }
  return w;
}

const shown = (w, text) => text.replace(/@?[a-z0-9][a-z0-9-]*/g, (word) => w.display.get(word) ?? word);
const routing = (w) => ({ routing: ROUTING, now: w.now() });
// A person acts as their own account (`human`), a bot by its mail name (`positionConversations.js` `actsAs`).
const human = (by) => typeof by === "string" && by.startsWith("@");

const OPS = {
  send(w, s) {
    const by = w.mailOf(s.actor);
    const current = chart(w.sql);
    const acting = actsAs(current, by, s.as, { now: w.now(), human: human(by) });
    const target = seatOf(current.seats, String(s.to).replace(/^role:/, ""));
    if (!acting || !target) return { ok: false, error: "access" };
    const path = conversationPath(acting.seat.id, target.id);
    if (!path) return { ok: false, error: "access" };
    const sent = w.write(path, { from: by, to: "role:" + target.id, mailKind: s.ask ? "ask" : "note", text: `[topic: ${s.topic}] ${s.text}` });
    const out = { ok: true, conversation: path, thread: sent.line.thread, wakes: sent.told.map((b) => w.display.get(b) ?? b) };
    if (s.ask) {
      const owedBy = workedBy(current, target.id)?.id ?? null;
      if (out.wakes.length === 0 && workedBy(current, target.id)?.actor === by) out.wakes = [s.actor];
      Object.assign(out, { ref: w.refOf(sent.noteId, sent.line.thread, target.id), owedBy });
    }
    return out;
  },
  reply(w, s) {
    const by = w.mailOf(s.actor);
    if (!s.ref) {
      const found = candidatesFrom(w.sql, w.bots, { as: s.as, by, to: String(s.to ?? "").replace(/^role:/, ""), ...routing(w), human: human(by) });
      if (!found.ok) return found;
      const candidates = found.items.map((i) => w.topicOf(i.noteId, i.thread));
      const sent = OPS.send(w, { ...s, ask: false });
      return { ...sent, settled: [], candidates };
    }
    const ref = w.aliases.get(s.ref) ?? s.ref;
    const check = answerable(w.sql, w.bots, { ref, as: s.as, by, ...routing(w), human: human(by) });
    if (!check.ok) return check;
    const path = w.pathById(check.noteId);
    const thread = w.threadNames.get(check.thread) ?? check.thread;
    const settled = [w.topicOf(check.noteId, check.thread)];
    if (check.repeat) return { ok: true, note: path, thread, settled, receipt: check.receipt, signer: shown(w, check.signer) };
    const opener = w.openerAt(check.noteId, check.thread);
    w.write(path, { from: by, to: "everyone", mailKind: "note", replyTo: opener, text: s.text });
    const current = chart(w.sql);
    const acting = actsAs(current, by, s.as, { now: w.now(), human: human(by) });
    const done = settleRef(w.sql, { ref, by, at: w.now(), signer: check.signer, acting });
    return { ok: true, note: path, thread, settled, receipt: done.receipt, signer: shown(w, check.signer) };
  },
  inbox(w, s) {
    const found = positionInbox(w.sql, w.bots, { as: s.as, by: w.mailOf(s.actor), ...routing(w), human: human(w.mailOf(s.actor)) });
    if (!found.ok) return found;
    return { ok: true, count: found.items.length, topics: found.items.map((i) => w.topicOf(i.noteId, i.thread)), refs: found.items.map((i) => i.ref) };
  },
  reassign(w, s) {
    w.holders.set(s.position, s.holder ?? null);
    w.publish();
    return { ok: true };
  },
};

function apply(w, step) {
  const op = OPS[step.op];
  if (!op) throw new Error(`the store adapter has no ${step.op} op (not part of SUPA-234)`);
  return op(w, step);
}
