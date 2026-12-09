/**
 * Bug reports go to the bot that holds their area (bug routing, decided 2026-12-04).
 *
 * Each report becomes one named ask in the mailbox of the bot that holds the report's area, due 48 hours after it was
 * filed. Unanswered at 36 hours it gets one nudge; at 48 hours it moves up to the parent area's holder and the miss is
 * named. A report nobody holds up to the root goes to Steve Jobs, and Hermes is flagged. This object decides every
 * line and keeps the ledger in its own SQL; the gateway writes the lines into the mailboxes (`data/sync/bugRouting.js`),
 * and a line in a bot's own `bots/<bot>/mail/` folder then reaches the bot as any other mail does (`botMail.js`).
 *
 *   - **Ids, paths and times only.** A line carries the report's path and its reference. This object never reads a
 *     tex-bugs note's body, only its `reference:` and `filed:` front matter, so no report's words reach a line, a row
 *     or a log.
 *   - **Holders are read at plan time.** Each plan reads every `about.md` on the way up again, so an area whose holder
 *     changed moves its open asks, rather than leaving them with whoever held the area when the report was filed.
 *   - **Answers are mail.** A reply in an ask's thread, or the sheet's `answered` cell, closes the route. Nothing else
 *     marks a report answered, and nothing asks a bot whether it is.
 *   - **Deterministic.** No model reads any of it. With the flag off (`CONTEXT_BUG_ROUTING` not "on") nothing is read,
 *     written or sent, and the ledger tables are not even created.
 */
import mail from "../../../../packages/shared/src/mail.cjs";
import { botOfArea } from "./botMail.js";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";

const { isNotePath } = fileKinds;

export const BUG_NUDGE_MS = 36 * 60 * 60 * 1000;
export const BUG_DUE_MS = 48 * 60 * 60 * 1000;
/** A report filed longer ago than this when first seen is not routed (the inbox keeps two weeks: botInbox BOT_INBOX_KEPT_MS). */
export const BUG_KEPT_MS = 14 * 24 * 60 * 60 * 1000;
/** A report first routed more than this after filing (the backlog when the flag turns on) gets its clock from routing. */
export const BUG_LATE_MS = 2 * 60 * 60 * 1000;
export const BUG_ROOT_HOLDER = "Steve Jobs";
export const BUG_FLAG_TO = "Hermes";
/** The mail sender name on every routed line, and the mailbox note's name: `<bot folder>/mail/bug-routing.md`. */
export const BUG_SENDER = "bug-routing";
export const bugRoutingOn = (env) => env?.CONTEXT_BUG_ROUTING === "on";
export const BUG_REFERENCE = /^[0-9a-f]{32}$/;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bug_routes (ref TEXT PRIMARY KEY, report TEXT NOT NULL, filed INTEGER NOT NULL, start INTEGER NOT NULL, area TEXT, holder TEXT NOT NULL, mail TEXT NOT NULL, note TEXT NOT NULL, opened TEXT NOT NULL, nudged INTEGER NOT NULL DEFAULT 0, escalated INTEGER NOT NULL DEFAULT 0, esc_holder TEXT, esc_mail TEXT, esc_note TEXT, esc_opened TEXT, answered INTEGER, closed INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS ws_bug_misses (ref TEXT NOT NULL, holder TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_bug_misses_ref ON ws_bug_misses (ref, holder)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const iso = (ms) => new Date(ms).toISOString();

/** The words of one routed line: only paths, the reference, times and bot names. */
export function bugLineText({ stage, report, ref, due, holder = null, missedBy = null }) {
  const short = String(ref).slice(0, 8);
  switch (stage) {
    case "ask":
      return `[topic: Bug report ${short}] A bug report waits for your answer, due ${due}. Report: ${report}, reference ${ref}. Reply in this thread when it is answered; your reply marks it answered on its row.`;
    case "move":
      return `[topic: Bug report ${short}] A bug report moved to you from ${missedBy ?? "its last holder"}, due ${due}. Report: ${report}, reference ${ref}. Reply in this thread when it is answered.`;
    case "nudge":
      return `Reminder: bug report ${ref} (${report}) is due ${due} and has no answer yet.`;
    case "escalate":
      return `[topic: Bug report ${short} escalated] ${missedBy} missed the 48-hour answer on bug report ${ref} (${report}). It is yours now; reply in this thread when it is answered.`;
    case "close":
      return `Closed: bug report ${ref} ${holder ? `moved to ${holder}` : "is answered"}.`;
    case "flag":
      return missedBy
        ? `${missedBy} missed bug report ${ref} (${report}) and nobody holds an area above it.`
        : `No holder found for bug report ${ref} (${report}) up to the root; it went to ${holder}.`;
    default:
      throw new Error(`bugLineText: unknown stage ${stage}`);
  }
}

/** The folders from `start` up to the areas root, the start first; [] when `start` is not inside the root. */
function chainOf(start, root) {
  const top = typeof root === "string" ? root.replace(/\/+$/, "") : "";
  if (top === "" || typeof start !== "string" || (start !== top && !start.startsWith(`${top}/`))) return [];
  const parts = start.split("/");
  const depth = top.split("/").length;
  const chain = [];
  for (let n = parts.length; n >= depth; n -= 1) chain.push(parts.slice(0, n).join("/"));
  return chain;
}

/** The area above `area`, or null at the root (and for no area). */
const parentOf = (area, root) => chainOf(area, root)[1] ?? null;

/** A note's front matter fields from `facts.props`' JSON, `{}` when there are none or they do not parse. */
function frontMatter(json) {
  try {
    return JSON.parse(json ?? "null")?.properties ?? {};
  } catch {
    return {};
  }
}

/**
 * @param sql the object's SQL (exec(query, ...binds) → cursor with toArray())
 * @param deps {
 *   env,                         // flag read here too: off → plan/failed answer {served: false}
 *   facts,                       // facts.props({paths: [...]}, () => true) → {props: [{path, props (JSON string), sealed}]}
 *   bots,                        // {cardOf(holder) → {folder, ...}|null, mailOf(holder) → mail name}
 *   rows,                        // rows.byPath(path) → {noteId, path}|null ; rows.filesUnder(prefix) → [{path, ...}]
 *   objects,                     // objects.get(`notes/${noteId}.md`) → {body: Uint8Array}|null
 *   areasRoot: () => string|null,// the Areas folder path, e.g. "areas"
 *   now = Date.now, log = (line) => console.log(line)
 * }
 * @returns {{ plan({sheet, area, reports}), failed({lines}), misses() }}
 */
export function bugRoutes(sql, deps) {
  const { env, facts, bots, rows, objects, areasRoot, now = Date.now, log = (line) => console.log(line) } = deps;
  const root = () => areasRoot() ?? null;
  let made = false;
  const on = () => bugRoutingOn(env);
  const ready = () => {
    if (made) return;
    for (const statement of SCHEMA) sql.exec(statement);
    made = true;
  };
  const query = (text, ...binds) => all(sql.exec(text, ...binds));
  const routeOf = (ref) => query("SELECT * FROM ws_bug_routes WHERE ref = ?", ref)[0] ?? null;
  const setRoute = (ref, fields) => {
    const keys = Object.keys(fields);
    sql.exec(`UPDATE ws_bug_routes SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE ref = ?`, ...keys.map((key) => fields[key]), ref);
  };

  /** The mailbox a bot's routed lines go to: its own folder's `mail/bug-routing.md`, never an area's. */
  const mailboxOf = (holder) => {
    const card = bots.cardOf(holder);
    return card ? { path: `${card.folder}/mail/${BUG_SENDER}.md`, to: bots.mailOf(holder) } : null;
  };
  const holderAt = (area, holder, not) => {
    const box = mailboxOf(holder);
    return box === null || box.to === not ? null : { area, holder, mail: box.to, note: box.path };
  };

  /** The holder of `start` or the nearest area above it, skipping `not` (a mail name); the root's holder as the last resort. */
  function resolve(start, { not = null } = {}) {
    for (const area of chainOf(start, root())) {
      const about = facts.props({ paths: [`${area}/about.md`] }, () => true).props?.[0];
      if (!about || about.sealed) continue;
      const holder = botOfArea(about.props, bots);
      const found = holder === null ? null : holderAt(area, holder, not);
      if (found !== null) return found;
    }
    const top = holderAt(null, BUG_ROOT_HOLDER, not);
    return top === null ? null : { ...top, root: true };
  }

  /** Tex-bugs notes in this workspace that carry a reference: their path and front matter only, never their body. */
  function noteReports() {
    const prefix = root();
    if (!prefix) return [];
    const paths = rows
      .filesUnder(`${prefix}/tex-bugs/`)
      .map((row) => row.path)
      .filter((path) => typeof path === "string" && isNotePath(path));
    if (paths.length === 0) return [];
    return (facts.props({ paths }, () => true).props ?? [])
      .filter((each) => !each.sealed)
      .map((each) => {
        const fields = frontMatter(each.props);
        return {
          path: each.path,
          ref: String(fields.reference ?? "").trim(),
          filed: Date.parse(String(fields.filed ?? "")),
          answered: String(fields.answered ?? "").trim() !== "",
          // A filed note may name its own area (a folder under the Areas folder); else the sync's `bug_area` is used.
          area: typeof fields.area === "string" && fields.area.trim() !== "" ? fields.area.trim().replace(/\/+$/, "") : null,
        };
      });
  }

  /** One report per reference: the sheet's rows and the tex-bugs notes, the note's path preferred, the earliest filing. */
  function foldReports(sheet, reports) {
    const byRef = new Map();
    const put = (ref, filed, answered, path, fromNote, area = null) => {
      if (typeof ref !== "string" || !BUG_REFERENCE.test(ref) || !Number.isFinite(filed)) return;
      const seen = byRef.get(ref);
      if (seen === undefined) {
        byRef.set(ref, { ref, report: path, filed, answered: Boolean(answered), area });
        return;
      }
      if (fromNote) {
        seen.report = path;
        seen.area = area;
      }
      seen.filed = Math.min(seen.filed, filed);
      seen.answered = seen.answered || Boolean(answered);
    };
    const sheetPath = typeof sheet === "string" ? sheet : "";
    for (const each of Array.isArray(reports) ? reports : []) put(each?.ref, each?.filed, each?.answered, sheetPath, false);
    for (const note of noteReports()) put(note.ref, note.filed, note.answered, note.path, true, note.area);
    return [...byRef.values()];
  }

  /** The thread's answer: the first mail in it from anyone but the sender, as ms; null while none. */
  function answeredIn(path, opened) {
    const id = rows.byPath(path)?.noteId;
    const body = id ? objects.get(`notes/${id}.md`)?.body : null;
    if (!body) return null;
    const events = mail.parseMail(new TextDecoder().decode(body)).events.filter((event) => event.kind === "mail");
    const opener = events.find((event) => event.from === BUG_SENDER && event.at === opened);
    if (!opener) return null;
    const reply = events.find((event) => event.thread === opener.thread && event.from !== BUG_SENDER);
    return reply ? Date.parse(reply.at) : null;
  }

  const threadsOf = (route) => [
    ...(route.opened === "" ? [] : [{ path: route.note, to: route.mail, opened: route.opened }]),
    ...(route.esc_opened === null || route.esc_opened === "" ? [] : [{ path: route.esc_note, to: route.esc_mail, opened: route.esc_opened }]),
  ];

  /**
   * One line, its `at` the plan's time plus its place in the plan (no two lines of one plan share a time). Returns the
   * `at`, which the ledger keeps as the thread's opener.
   */
  function emit(c, ref, stage, box, { mailKind, replyTo = null, report = "", due = null, holder = null, missedBy = null }) {
    const at = iso(c.t + c.lines.length);
    const text = bugLineText({ stage, report, ref, due, holder, missedBy });
    c.lines.push({ ref, stage, path: box.path, to: box.to, mailKind, replyTo, at, text });
    return at;
  }

  const closeThread = (c, ref, thread, holder = null) =>
    emit(c, ref, "close", thread, { mailKind: "close", replyTo: thread.opened, holder });

  function flag(c, ref, report, { holder = null, missedBy = null }) {
    const box = mailboxOf(BUG_FLAG_TO);
    if (box === null) {
      log(JSON.stringify({ event: "bug_route_root_unflagged" }));
      return;
    }
    emit(c, ref, "flag", box, { mailKind: "note", report, holder, missedBy });
  }

  /** Rule B: a report with no route yet gets its ask. */
  function ask(c, report) {
    if (report.filed < c.t - BUG_KEPT_MS) return;
    const r = resolve(report.area ?? c.area);
    if (r === null) {
      log(JSON.stringify({ event: "bug_route_no_holder" }));
      return;
    }
    const start = report.filed >= c.t - BUG_LATE_MS ? report.filed : c.t;
    const opened = emit(c, report.ref, "ask", { path: r.note, to: r.mail }, { mailKind: "ask", report: report.report, due: iso(start + BUG_DUE_MS) });
    if (r.root) flag(c, report.ref, report.report, { holder: BUG_ROOT_HOLDER });
    sql.exec(
      "INSERT INTO ws_bug_routes (ref, report, filed, start, area, holder, mail, note, opened) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      report.ref,
      report.report,
      report.filed,
      start,
      r.area,
      r.holder,
      r.mail,
      r.note,
      opened
    );
  }

  /** Rule A: the sheet says answered, so every open thread is closed. */
  function closeAll(c, route) {
    for (const thread of threadsOf(route)) closeThread(c, route.ref, thread);
    setRoute(route.ref, { answered: c.t, closed: 1 });
  }

  /** Rule C.1: a reply in an open thread answers the report; the other open thread is closed. */
  function answer(c, route) {
    const threads = threadsOf(route);
    for (const thread of threads) {
      const at = answeredIn(thread.path, thread.opened);
      if (at === null) continue;
      for (const other of threads) if (other !== thread) closeThread(c, route.ref, other);
      setRoute(route.ref, { answered: at, closed: 1 });
      c.answered.push({ ref: route.ref, at: iso(at) });
      return true;
    }
    return false;
  }

  /** Rule C.2: while not escalated, an open ask follows its area's holder. */
  function move(c, route, report) {
    if (route.escalated === 1) return;
    const r = resolve(report.area ?? c.area);
    if (r === null || r.mail === route.mail) return;
    // A move whose ask could not be written left no thread open to close (`failed`).
    if (route.opened !== "") closeThread(c, route.ref, { path: route.note, to: route.mail, opened: route.opened }, r.holder);
    const opened = emit(c, route.ref, "move", { path: r.note, to: r.mail }, {
      mailKind: "ask",
      report: route.report,
      due: iso(route.start + BUG_DUE_MS),
      missedBy: route.holder,
    });
    setRoute(route.ref, { holder: r.holder, mail: r.mail, note: r.note, area: r.area, opened });
  }

  /** Rule C.3: one nudge, before escalation, to the primary holder. */
  function nudge(c, route) {
    emit(c, route.ref, "nudge", { path: route.note, to: route.mail }, {
      mailKind: "ask",
      replyTo: route.opened,
      report: route.report,
      due: iso(route.start + BUG_DUE_MS),
    });
    setRoute(route.ref, { nudged: 1 });
  }

  /** Rule C.4: the miss is named, and the ask moves to the parent area's holder (or Hermes when nobody is above). */
  function escalate(c, route) {
    const seen = query("SELECT ref FROM ws_bug_misses WHERE ref = ? AND holder = ?", route.ref, route.holder)[0];
    if (seen === undefined) sql.exec("INSERT INTO ws_bug_misses (ref, holder, at) VALUES (?, ?, ?)", route.ref, route.holder, c.t);
    log(JSON.stringify({ event: "bug_route_missed", holder: route.holder }));
    const p = resolve(parentOf(route.area, root()), { not: route.mail });
    if (p !== null) {
      const opened = emit(c, route.ref, "escalate", { path: p.note, to: p.mail }, {
        mailKind: "ask",
        report: route.report,
        missedBy: route.holder,
      });
      setRoute(route.ref, { escalated: 1, nudged: 1, esc_holder: p.holder, esc_mail: p.mail, esc_note: p.note, esc_opened: opened });
      return;
    }
    flag(c, route.ref, route.report, { missedBy: route.holder });
    setRoute(route.ref, { escalated: 1, nudged: 1 });
  }

  /**
   * The lines one sheet and the tex-bugs notes call for, at `now`. `{served: false}` with the flag off.
   * `answered` is `[{ref, at}]` for the sheet to be written with (the first reply's time).
   */
  function plan({ sheet = null, area = null, reports = [] } = {}) {
    if (!on()) return { served: false };
    ready();
    const c = {
      t: now(),
      area: typeof area === "string" && area.trim() !== "" ? area.trim() : null,
      lines: [],
      answered: [],
    };
    for (const report of foldReports(sheet, reports)) {
      const route = routeOf(report.ref);
      if (report.answered) {
        if (route !== null && route.closed === 0) closeAll(c, route);
        continue;
      }
      if (route === null) {
        ask(c, report);
        continue;
      }
      if (route.closed === 1 || answer(c, route)) continue;
      move(c, route, report);
      const current = routeOf(report.ref);
      // A holder with no ask written yet (a move handed back) is not nudged or charged a miss until it has one.
      if (current.opened === "") continue;
      if (current.escalated === 0 && c.t >= current.start + BUG_DUE_MS) escalate(c, current);
      else if (current.escalated === 0 && current.nudged === 0 && c.t >= current.start + BUG_NUDGE_MS) nudge(c, current);
    }
    return { served: true, lines: c.lines, answered: c.answered };
  }

  /** The gateway could not write these lines: undo what the plan recorded for them, so the next run plans them again. */
  function failed({ lines = [] } = {}) {
    if (!on()) return { served: false };
    ready();
    for (const { ref, stage } of Array.isArray(lines) ? lines : []) {
      if (typeof ref !== "string" || routeOf(ref) === null) continue;
      if (stage === "ask") sql.exec("DELETE FROM ws_bug_routes WHERE ref = ?", ref);
      else if (stage === "nudge") setRoute(ref, { nudged: 0 });
      else if (stage === "escalate") setRoute(ref, { escalated: 0, esc_holder: null, esc_mail: null, esc_note: null, esc_opened: null });
      // The new holder's ask was not written: no thread is open, and the next plan moves it again.
      else if (stage === "move") setRoute(ref, { mail: "", opened: "" });
      else if (stage === "close") setRoute(ref, { closed: 0, answered: null });
    }
    return { served: true };
  }

  /** The named misses, oldest first: `[{ref, holder, at}]`. */
  function misses() {
    ready();
    return query("SELECT ref, holder, at FROM ws_bug_misses ORDER BY at, rowid").map((row) => ({ ref: row.ref, holder: row.holder, at: row.at }));
  }

  /**
   * Who a stuck usage sync is told about: the holder of `area` (the sync's `bug_area`) or the nearest area above it,
   * as its routed lines' mailbox. `{served: false}` with the flag off; `holder: null` when nobody holds one.
   */
  function holder({ area = null } = {}) {
    if (!on()) return { served: false };
    const r = resolve(typeof area === "string" && area.trim() !== "" ? area.trim() : null);
    return { served: true, holder: r === null ? null : { holder: r.holder, path: r.note, to: r.mail } };
  }

  return { plan, failed, misses, holder };
}
