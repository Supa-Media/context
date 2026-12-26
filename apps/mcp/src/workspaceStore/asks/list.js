/**
 * Someone's asks for an agent to sort (SUPA-292): exactly the page's Asks list (`mailRows/asks.js`), with what it takes
 * to tell a stale ask from a live one. Seyi, 2026-12-22: "out of all these asks, which one are stale, which one can be
 * closed".
 *
 *   ws.asks.list { for?, next?, …who is asking } → { served, ok, at, you, directs, team, counts?, next, people, notes }
 *
 * **Whose list.** The caller's own with no `for`; else a person's (`@handle`), a position's holder's (`pos-1`) or a
 * bot's (its mail name). Naming someone needs no power (Seyi, 2026-12-22: "I don't think we should have like access
 * rules": an ask is as open as the note it is in). It never widens what is read either: every note is judged for the
 * caller, never for whoever is named. For somebody else a position review is left out, since who may know of one is
 * decided by position and not by a note, and so are the counts, which would say one was left out.
 *
 * **Whose job.** `assistant` is who goes through this person's asks: "Tex", a bot of theirs, or null (`looks.js`
 * `assistantsOf`), so Tex knows from the list alone whether that is its position.
 *
 * **What Tex has.** An ask sent to a position Tex holds, while Tex works it (`../texInbox.js`), carries `with_tex: true`:
 * the person's page does not show it, so an agent never tells them it waits on them.
 *
 * **Facts.** On each ask: `age_days`; `last_at`, `last_from` and `messages` from its thread's row; `asked`, on the person's own, what the ask
 * itself says, so nobody has to open each thread to learn that one ends tonight (never on one Tex has, which it may answer only from what
 * it opened); `last_text`, the start
 * of its newest message where that is not the ask itself, since an answer nobody closed on is what settles most; `asker_waiting`,
 * whether the thread still stands waiting; `asker_gone`, whether whoever asked has left that mail or is no person,
 * position or bot here; `opened`, on an approval in mail, whether the person has read its thread to the end, told to them and their Tex and to no bot; and `work`, the projects its subject, words or note name, with their status and whether that
 * says finished; beside them `looked`, whether an assistant left it for the person (`looks.js`, which takes `at` back as
 * `seen`), and `rule`, what one of the person's standing rules says of it, where one fits (`rules.js`). Null is not known. No fact is a verdict: the agent reads them, and the thread, and decides.
 */

import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { isFinished } from "../ownedProjects.js";
import { serveMailRowAsk, standing } from "../mailRows/reads.js";
import { mailReader } from "../mailRows/reader.js";
import { MAIL_ROW_TABLES as T, seqOf } from "../mailRows/schema.js";
import { all } from "../mailRows/walk.js";
import { assistantsOf, cardsIn } from "./looks.js";
import { readerNamed } from "./named.js";
import { rulesFor } from "./rules.js";
import { hasOpened } from "../unopenedApprovals.js";

const { excerptOf } = mailThreads;
export const ASKS_LIST_OP = "ws.asks.list";
const SECTIONS = ["you", "directs", "team"];
const DAY_MS = 86_400_000;
/** The newest messages of a thread read for the projects it names. */
const READ_MESSAGES = 10;
/** The most of an ask's own words a fact carries. */
const MAX_ASKED = 600;
const PROJECT_ID = /\b[A-Z][A-Z0-9-]{0,40}-[1-9]\d{0,6}\b/g;
const PROJECT_FOLDER = /(?:^|[\s([`"'<])((?:[\w-]+\/)?projects\/[\w-]+)(?=\/|[\s)\]`"'>|.,;:]|$)/g;

const text = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;

/** The project notes some words name: their ids, and the folders of `projects/<name>`. */
function namedIn(words) {
  return { ids: new Set(words.match(PROJECT_ID) ?? []), folders: new Set([...words.matchAll(PROJECT_FOLDER)].map((match) => match[1])) };
}

/** One mail ask's thread, as this reader may see it, or null. */
function threadOf(store, judge, ask) {
  if (ask.thread === null) return null;
  const row = all(store.sql.exec(`SELECT id, note_id, topic, state, waiting_on, since, closes_at, last_at, last_from, count, closed_by, reason, archived FROM ${T.threads} WHERE id = ?`, ask.thread))[0];
  if (row === undefined) return null;
  // Words moved to an archive copy are that copy's to show.
  const copy = row.archived === null ? null : store.rows.byNoteId(row.archived);
  return row.archived !== null && (copy === null || !judge.sees(copy)) ? null : { ...row, copy: copy?.path ?? null };
}

/** Whether `from` wrote in a note's mail and left it. */
export function hasLeft(store, noteId, from) {
  try {
    const gone = JSON.parse(all(store.sql.exec(`SELECT gone FROM ${T.notes} WHERE note_id = ?`, noteId))[0]?.gone ?? "[]");
    return Array.isArray(gone) && gone.includes(from);
  } catch {
    return false;
  }
}

/** The projects named on a page of asks, looked up once for all of them: `(named) => [{ id, path, title, status, finished }]`. */
function projectsFor(store, judge, names, notes) {
  const sees = (path) => judge.sees({ path });
  const wanted = names.filter((named) => named !== null);
  if (typeof store.facts?.props !== "function") return () => [];
  const byId = new Map();
  if (wanted.some((named) => named.ids.size > 0)) for (const { id, path } of store.facts.projectList({ index: "serve", sheets: false }, sees).projects) byId.set(id, path);
  const pathsOf = (named) => [...new Set([...[...named.ids].flatMap((id) => byId.get(id) ?? []), ...[...named.folders].map((folder) => `${folder}/about.md`)])];
  const paths = [...new Set(wanted.flatMap(pathsOf))];
  const held = new Map();
  if (paths.length > 0) {
    for (const { path, props } of store.facts.props({ paths: paths.slice(0, 1_000) }, sees).props) {
      let read = null;
      try {
        read = JSON.parse(props ?? "null");
      } catch {
        // A note whose facts can't be read is no project to say anything of.
      }
      const own = read?.properties ?? null;
      if (own === null || own.status === undefined) continue;
      const status = Array.isArray(own.status) ? own.status.join(" ") : String(own.status);
      held.set(path, { id: text(own.id) ? own.id : null, path, title: text(own.title) ? own.title : null, status, finished: isFinished(status) });
    }
  }
  return (named) =>
    pathsOf(named).flatMap((path) => {
      if (!held.has(path)) return [];
      notes[path] = path;
      return [held.get(path)];
    });
}

/** What an ask says, on one line without its marks, cut where it runs long; null for no words. */
function wordsOf(said) {
  const line = String(said ?? "").replace(/^\[topic: [^\]\n]*\] ?/, "").replace(/^\[approval\] ?/, "").replace(/\s+/g, " ").trim();
  if (line === "") return null;
  return line.length <= MAX_ASKED ? line : `${line.slice(0, MAX_ASKED - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

/** The ask's own message, looked up by when it was asked: any number of newer ones may have been written under it. */
function askedIn(store, thread, at) {
  return all(store.sql.exec(`SELECT text FROM ${T.messages} WHERE thread = ? AND archived IS ? AND seq >= ? AND seq < ? AND at = ? ORDER BY mail_kind = 'ask' DESC, seq LIMIT 1`, thread.id, thread.archived, seqOf(at), seqOf(at + 1), at))[0]?.text;
}

/** Each ask with its facts. Every note a fact came from is added to `notes`, which the gateway judges again. */
function withFacts(store, judge, answer, now, person) {
  const asks = SECTIONS.flatMap((section) => answer[section]);
  const read = asks.map((ask) => {
    const thread = threadOf(store, judge, ask);
    if (thread?.copy) answer.notes[thread.copy] = thread.copy;
    const said = thread === null ? [] : all(store.sql.exec(`SELECT text FROM ${T.messages} WHERE thread = ? AND archived IS ? ORDER BY seq DESC LIMIT ?`, thread.id, thread.archived, READ_MESSAGES));
    return { thread, said, named: namedIn([ask.topic ?? "", ask.note, ...said.map((row) => row.text)].join("\n")) };
  });
  const workOf = projectsFor(store, judge, read.map((each) => each.named), answer.notes);
  asks.forEach((ask, n) => {
    const { thread, said, named } = read[n];
    ask.facts = {
      age_days: Math.max(0, Math.floor((now - ask.since) / DAY_MS)),
      last_at: thread?.last_at ?? null,
      last_from: thread?.last_from ?? null,
      messages: thread?.count ?? null,
      ...(answer.you.includes(ask) && ask.with_tex !== true ? { asked: thread === null ? null : wordsOf(askedIn(store, thread, ask.since)) } : {}),
      last_text: said.length > 1 ? excerptOf(said[0].text) : null,
      asker_waiting: thread === null ? null : standing(thread, now).state === "waiting",
      asker_gone: ask.from === null ? null : answer.people[ask.from]?.kind === "app" || (thread !== null && hasLeft(store, thread.note_id, ask.from)),
      ...(ask.approval === true && thread !== null && text(person) ? { opened: hasOpened(store.sql, person, thread.id) } : {}),
      work: workOf(named),
    };
  });
}

/** `rule` on each of the person's own asks one of their standing rules fits: what it would do, and which rule it is. */
function withRules(store, judge, named, answer, now) {
  const { person } = mailReader(store, named, judge);
  if (person === null) return null;
  const said = rulesFor({ sql: store.sql, store, judge, now }, { person, asks: answer.you });
  for (const ask of answer.you) {
    if (!said.has(ask.ask)) continue;
    ask.rule = said.get(ask.ask);
    for (const rule of [ask.rule.rule, ...(ask.rule.conflict ?? [])]) answer.notes[rule.note] = rule.note;
  }
  return person;
}

/** Who goes through these for the person they wait on, by name: "Tex", their own bot, or null for nobody. */
function assistantFor(store, judge, named) {
  const reader = mailReader(store, named, judge);
  const cards = reader.person === null ? null : cardsIn(store);
  if (cards === null) return null;
  const names = [...assistantsOf(cards, reader)];
  return names.length === 1 ? reader.describe(names[0]).name : null;
}

/** `ws.asks.list`, for the reader `judge` was made for; `fields` carries who they are, from the session. */
export function serveAsksList(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge) return { served: false };
  const caller = { userId: fields.userId ?? null, grantId: fields.grantId ?? null, helper: fields.helper ?? null, handles: Array.isArray(fields.handles) ? fields.handles.filter(text) : [] };
  const named = fields.for === undefined ? caller : text(fields.for) ? readerNamed(store, fields.for, caller) : null;
  if (named === null) return { served: true, ok: false, error: "nobody" };
  const answer = serveMailRowAsk(store, { ask: "asks", next: fields.next, userId: null, grantId: null, helper: null, handles: [], ...named }, judge, { now, withTex: true });
  if (answer.served !== true) return { served: false };
  if (answer.error !== undefined) return { served: true, ok: false, error: "next" };
  // A person's own account is theirs whichever of their apps or bots asks; anybody else is told of no review.
  const own = named === caller || (text(named.userId) && named.userId === caller.userId);
  if (!own) {
    for (const section of SECTIONS) answer[section] = answer[section].filter((ask) => ask.source !== "review");
    delete answer.counts;
  }
  // What they have opened is theirs alone: no bot is told, on its own list or on theirs.
  withFacts(store, judge, answer, now, own ? mailReader(store, caller, judge).person : null);
  // Whose asks these are, by account, for the gateway to run their rules by; it is never shown (`tools/asks.js`).
  const whose = withRules(store, judge, named, answer, now);
  return { ...answer, assistant: assistantFor(store, judge, named), whose, at: now, ok: true };
}
