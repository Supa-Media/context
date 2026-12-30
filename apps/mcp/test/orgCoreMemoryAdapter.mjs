// The SUPA-235 (position memory) adapter for the org-core acceptance fixtures (`orgCoreHarness.mjs`): the same
// `create`/`apply` shape as `orgCoreReference.mjs`, over the real pieces instead of a model.
//   - the seats are what the position notes would give (`orgChart`), the links are in the decision ledger,
//     re-seeded on a holder change;
//   - role mail is indexed by `indexPositionLine` and listed by `positionAsks`, the workspace object's own code;
//   - who may write or search a position's records is `memoryAccess` over the chart read back from the ledger, a save to
//     a bot's folder is `wrongPlace`, and a record is signed by `signRecord`: the rules `positionMemorySave.js` applies
//     to every save and search through the gateway (that glue is held in `positionMemorySave.test.mjs`);
//   - a search is aimed at the acting position's folder, as the runner's prompt tells a bot to search, and leaves out
//     every other position's records (`isMemoryRecord`).
// Bound bots stand for the connection: a bot step is a connection bound as that bot, a person's step one signed in as
// them. The fixture's people and bots are invented.
import { DatabaseSync } from "node:sqlite";

import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { replaceChart, seedChart } from "./orgSeats.mjs";
import { orgChart } from "../src/workspaceStore/orgChart.js";
import { indexPositionLine, positionAsks, preparePositions } from "../src/workspaceStore/positionMail.js";
import { isMemoryRecord, memoryAccess, memoryPathOf, memoryPrefixOf, positionClaimOf, signRecord, wrongPlace } from "../src/organization/positionMemory.js";

const ORG = { hold: [] };

function sqlOf() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
}

/** The fixture's seed as the chart `publishChart` stores: `mailSeats` and assistant `links`. */
function chartOf(seed, holders) {
  const kindOf = (p) => seed.actors?.[holders.get(p.id) ?? p.holder]?.kind ?? "bot";
  const mailSeats = seed.positions.map((p) => ({
    id: p.id,
    kind: kindOf(p),
    actor: holders.get(p.id) ?? null,
    path: `organization/positions/${p.aliases?.[0] ?? p.id}.md`,
    parent: p.manager ?? null,
    areas: [],
    since: 0,
    ...(p.aliases?.length ? { aliases: p.aliases } : {}),
  }));
  const links = (seed.powers ?? []).map((l) => {
    const held = seed.positions.filter((p) => holders.get(p.id) === l.person).map((p) => p.id);
    const to = l.limit?.[0] ?? held[0];
    return { from: l.assistant, to, powers: l.powers, ...(l.limit ? { positions: l.limit } : {}), grantedBy: to, areas: [], actions: [], exclusions: [], expiresAt: null };
  });
  return { mailSeats, links, rules: [] };
}

const errorOf = (access) => ({ ok: false, error: access.error });

export function createMemoryAdapter({ bugs = [] } = {}) {
  const bug = new Set(bugs);
  return {
    create(seed) {
      const sql = sqlOf();
      const ledger = workspaceDecisionLedger(sql);
      preparePositions(sql);
      const holders = new Map(seed.positions.map((p) => [p.id, p.holder ?? null]));
      let version = 0;
      const publish = () => {
        const record = chartOf(seed, holders);
        const result = version ? replaceChart(sql, version, record) : seedChart(sql, record);
        if (!result.ok) throw new Error(`chart not published: ${result.reason}`);
        version = result.decision.version;
      };
      publish();
      // Every bot here is a card one person owns, so its position's mail is that person's (`positionMail.js` `owner`).
      const bots = { cardOfMail: (name) => (seed.actors?.[name]?.kind === "bot" ? { props: { belongs_to: "@owner" } } : null), mailOf: (v) => v };
      return { seed, sql, ledger, holders, publish, bots, notes: new Map(), next: 1, now: Date.parse("2026-12-16T09:00:00Z") };
    },
    apply(w, step) {
      return OPS[step.op](w, step, bug);
    },
  };
}

/** The connection a step stands for: bound as the bot, or signed in as the person. */
function callerOf(w, actor) {
  const bot = w.seed.actors?.[actor]?.kind === "bot";
  return { bots: bot ? [actor] : [], userId: bot ? "user-of-" + actor : actor, owner: false };
}

function chart(w) {
  const answer = w.ledger.read("chart");
  return { seats: orgChart(w.sql).seats, links: answer.decision.record.links };
}

function access(w, step, mode, part = null) {
  return memoryAccess({ ...chart(w), ...callerOf(w, step.actor), folder: step.as, mode, part, under: step.under ?? null, now: w.now });
}

const OPS = {
  saveLesson(w, s) {
    const path = s.path ?? `${memoryPrefixOf(s.as)}/lessons/lesson-${w.next++}.md`;
    const content = `---\nposition: ${s.as}\n${s.under ? `under: ${s.under}\n` : ""}---\n${s.text}\n`;
    if (wrongPlace(path, content)) return { ok: false, error: "wrong-place" };
    const found = memoryPathOf(path);
    if (!found) return { ok: false, error: "wrong-place" };
    const granted = memoryAccess({ ...chart(w), ...callerOf(w, s.actor), folder: found.folder, mode: "write", part: found.part, under: s.under ?? null, now: w.now });
    if (!granted.ok) return errorOf(granted);
    const signed = signRecord(content, granted);
    w.notes.set(path, signed);
    return { ok: true, author: /^written_by: "(.*)"$/m.exec(signed)[1], position: positionClaimOf(signed) };
  },
  search(w, s, bug) {
    const granted = access(w, s, "read");
    if (!granted.ok) return errorOf(granted);
    const prefix = memoryPrefixOf(granted.position) + "/";
    const hits = [...w.notes].filter(
      ([path, text]) => (bug.has("leakAcrossPositions") ? isMemoryRecord(path) : path.startsWith(prefix)) && text.includes(s.query),
    );
    return { ok: true, count: hits.length, authors: hits.map(([, text]) => /^written_by: "(.*)"$/m.exec(text)[1]) };
  },
  send(w, s) {
    if (!callerOf(w, s.actor).bots.length && w.holders.get(s.as) !== s.actor) return { ok: false, error: "access" };
    const thread = "t_" + w.next++;
    const at = new Date(++w.now).toISOString();
    indexPositionLine(w.sql, w.bots, "note-" + thread, { to: s.to, thread, from: s.actor, at, mailKind: s.ask ? "ask" : "fyi" }, { orgCore: ORG, now: w.now });
    w.topics = { ...w.topics, [thread]: s.topic };
    const row = w.sql.exec("SELECT position FROM ws_position_mail WHERE thread=?", thread).toArray()[0];
    return { ok: true, thread, owedBy: row?.position ?? null };
  },
  reassign(w, s) {
    w.holders.set(s.position, s.holder ?? null);
    w.publish();
    return { ok: true };
  },
  inbox(w, s) {
    const granted = access(w, s, "read");
    if (!granted.ok) return errorOf(granted);
    const seat = chart(w).seats.find((p) => p.id === granted.position);
    const names = [seat.id, ...(seat.aliases ?? [])];
    const asks = positionAsks(w.sql, w.bots, () => true, seat.actor, { orgCore: ORG, now: w.now }).filter((row) => names.includes(row.position));
    return { ok: true, count: asks.length, topics: asks.map((row) => w.topics[row.thread]) };
  },
};
