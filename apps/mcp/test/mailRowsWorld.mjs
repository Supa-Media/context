/**
 * A workspace object's Agent Mail for tests (SUPA-292): real rows, rules and members with the mail rows switched on, and
 * mail that is made up. Three members, all told apart by what the rules let them see:
 *
 *   ada   owner, in the group `hr`     sees both notes
 *   lin   member                       sees the team note only
 *   sam   editor                       sees the team note only
 */

import { durableSqlite } from "./durableSqlite.mjs";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";

export const MAIL_ROWS_ON = { CONTEXT_MAIL_ROWS: "on" };
/** A team note, and one held back to the group `hr`. */
export const TEAM_NOTE = "0199b000-0000-7000-8000-0000000000a1";
export const HR_NOTE = "0199b000-0000-7000-8000-0000000000a2";
export const TEAM_THREAD = `${TEAM_NOTE}:t_8f2a`;
export const HR_THREAD = `${HR_NOTE}:t_9c1b`;

const person = (userId, role, groups, at) => ({ userId, personalWorkspaceId: `ws_${userId}`, role, groups, at });

export function mailWorld({ env = MAIL_ROWS_ON } = {}) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  const members = workspaceMembers(sql);
  rows.pinWorkspace("ws_mail");
  rows.put([
    { id: "f1", path: "inbox", kind: "folder", at: 1 },
    { id: "r1", noteId: TEAM_NOTE, path: "inbox/mail/direct/pos-1--pos-4.md", kind: "file", storageKey: `notes/${TEAM_NOTE}.md`, etag: "e1", at: 1 },
    { id: "r2", noteId: HR_NOTE, path: "inbox/mail/direct/pos-2--pos-3.md", kind: "file", storageKey: `notes/${HR_NOTE}.md`, etag: "e2", at: 1 },
  ]);
  let version = 0;
  /** The rules as an owner sets them: who sees the team note, and who the held-back one. */
  const rules = ({ team = "team", hr = "@hr" } = {}) =>
    rows.putRules({
      etag: `m.${(version += 1)}`,
      accessVersion: version,
      folders: [{ prefix: "inbox", visibility: "team" }],
      notes: [{ path: "inbox/mail/direct/pos-1--pos-4.md", visibility: team }, { path: "inbox/mail/direct/pos-2--pos-3.md", visibility: hr }],
    });
  rules();
  rows.setHome("object");
  let clock = 1;
  members.put("members", [person("ada", "owner", ["hr"], clock), person("lin", "member", [], clock), person("sam", "editor", [], clock)]);
  members.setHome("object");
  const store = { sql, rows, members };
  store.mailRows = workspaceMailRows(sql, env, { rows, transact });
  if (store.mailRows !== null) {
    for (const [thread, note, chat] of [[TEAM_THREAD, TEAM_NOTE, "pos-1--pos-4"], [HR_THREAD, HR_NOTE, "pos-2--pos-3"]]) {
      sql.exec(
        "INSERT INTO ws_mail_threads (id, note_id, chat, topic, opened_by, state, last_at, last_from, excerpt, count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        thread, note, chat, "Budget check", "atlas", "open", 900, "atlas", "please look at the draft", 1,
      );
    }
  }
  return {
    sql,
    store,
    rules,
    regroup: (userId, role, groups) => members.put("members", [person(userId, role, groups, (clock += 1))]),
    leave: (userId) => members.remove("members", [userId], (clock += 1)),
    /** The judge and fields one read by `userId` has, as `serve.js` makes them for a mail op. */
    judged: (userId, over = {}) => {
      const fields = { scope: "team", groups: [], audience: "member", userId, ...over };
      return { fields, judge: judgeFor(rows, fields, members) };
    },
  };
}
