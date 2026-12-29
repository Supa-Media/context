/**
 * Mail whose work is over (SUPA-325; Seyi, 2026-12-24: "Mail about finished projects closes itself and wakes nobody").
 * On 2026-12-24, 45 of 99 threads between bots waited on two bots about projects that were already finished.
 *
 * A thread is over when its topic names projects by their ids, every one of them is finished, and each one's sheet was
 * saved after the thread last asked. So an ask that came after a project ended ("ORG-1 broke") is still an ask. Never
 * over: a thread a person wrote in, an approval, one somebody opened again, or one naming a project this reader can't
 * open. Read only; words are read for the approval mark and nothing else.
 */

import { isApproval } from "../mailRows/asks.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { threadKeyOf } from "../mailRows/seen.js";
import { all } from "../mailRows/walk.js";
import { obligations } from "../obligations.js";
import { isFinished } from "../ownedProjects.js";
import { readyReopens } from "./reopens.js";

const PROJECT_ID = /\b[A-Z][A-Z0-9-]{0,40}-[1-9]\d{0,6}\b/g;

/** The project ids a topic names, each once. */
export const projectsNamed = (topic) => (typeof topic === "string" ? [...new Set(topic.match(PROJECT_ID) ?? [])] : []);

/**
 * `(threadId) => [ids] | null` for one reader: the finished projects the thread was about, or null while its work is not
 * over. Only the projects its topic names are read, each once: a check-in read every project to tell of a few (SUPA-476).
 *
 * @param {any} store the workspace object's store
 * @param {(path: string) => boolean} sees
 */
export function finishedWork(store, sees) {
  const { sql, facts } = store;
  const ended = new Map();
  /** Every project, where the index could not look one up by its id and the whole list was read instead. */
  let every = null;

  /** The project that holds `id`, as `projectList` lists it, or undefined. */
  function projectOf(id) {
    if (every === null) {
      const { projects = [], index } = facts.projectList?.({ index: "serve", sheets: false, ids: [id] }, sees) ?? {};
      if (index?.answered === "index") return projects.at(-1);
      every = new Map(projects.map((project) => [project.id, project]));
    }
    return every.get(id);
  }

  /** When a finished project's sheet was last saved; null for one that is open, unknown or unreadable. */
  function endedAt(id) {
    if (ended.has(id)) return ended.get(id);
    const { path, updatedAt } = projectOf(id) ?? {};
    let at = null;
    try {
      const props = path === undefined ? null : facts.props({ paths: [path] }, sees).props?.[0]?.props;
      if (isFinished(JSON.parse(props ?? "null")?.properties?.status) && Number.isFinite(updatedAt)) at = updatedAt;
    } catch {
      // A status that can't be read is not known to be finished.
    }
    ended.set(id, at);
    return at;
  }

  return (threadId) => {
    const thread = all(sql.exec(`SELECT id, note_id, topic, COALESCE(since, last_at) AS asked FROM ${T.threads} WHERE id = ?`, threadId))[0];
    const ids = projectsNamed(thread?.topic);
    if (ids.length === 0 || !ids.every((id) => endedAt(id) !== null && thread.asked < endedAt(id))) return null;
    if (all(sql.exec(`SELECT 1 FROM ${T.messages} WHERE thread = ? AND sender LIKE '@%' LIMIT 1`, threadId)).length > 0 || isApproval(sql, threadId)) return null;
    obligations(sql);
    readyReopens(sql);
    const reopened = all(sql.exec("SELECT 1 FROM ws_ask_reopens r WHERE r.obligation IN (SELECT id FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ?) LIMIT 1", thread.note_id, threadKeyOf(threadId)?.id ?? ""));
    return reopened.length > 0 ? null : ids;
  };
}
