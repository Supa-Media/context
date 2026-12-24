// A workspace object's notes and tree rows over node:sqlite, with the mail rows hooked in where the object hooks them:
// inside the write of a note's bytes. Made-up mail only.
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { durableSqlite } from "./durableSqlite.mjs";

export const at = (minute, day = 20) => new Date(Date.UTC(2026, 11, day, 9, minute)).toISOString();
export const ms = (minute, day) => Date.parse(at(minute, day));
export const line = (time, from, to, text, { re, kind } = {}) => `- ${time} ${from} to ${to}${kind ? ` [${kind}]` : ""}${re ? ` [re ${re}]` : ""}: ${text}`;
export const note = (lines, words = "Words above the mail.") => `# Mail\n\n${words}\n\n\`\`\`mail\n${lines.map((each) => `${each}\n`).join("")}\`\`\`\n`;

export function workspace({ on = true, now = Date.parse(at(0, 21)) } = {}) {
  const { sql: raw, transact } = durableSqlite();
  const written = [];
  const sql = {
    exec(query, ...binds) {
      const table = /^\s*(?:INSERT INTO|DELETE FROM) (ws_mail_(?:messages|threads))/.exec(query)?.[1];
      if (table) written.push({ table, id: binds.find((bind) => typeof bind === "string") });
      return raw.exec(query, ...binds);
    },
  };
  const rows = workspaceRows(sql);
  const clock = { now };
  const flag = { on };
  let mail = null;
  const inner = texObjects(sql, { onPut: (key, change) => mail?.noted(key, change), onDelete: (key) => mail?.removed(key) });
  const objects = { ...inner };
  const told = [];
  const open = () => {
    const side = workspaceMailRows(sql, { CONTEXT_MAIL_ROWS: flag.on ? "on" : "off" }, { rows, objects, transact, now: () => clock.now });
    side?.changes.listen((change) => told.push(change));
    mail = side && { ...side.writer };
  };
  open();
  const turn = (value) => ((flag.on = value), open());
  const key = (id) => `notes/${id}.md`;
  let stamp = 0;
  const place = (id, path) => {
    const was = rows.byNoteId(id)?.path;
    rows.put([{ id: `row-${id}`, noteId: id, path, kind: "file", storageKey: key(id), at: (stamp += 1) }]);
    mail?.treeChanged({ paths: [was, path].filter(Boolean) });
  };
  const all = (query, ...binds) => raw.exec(query, ...binds).toArray();
  return {
    sql, rows, objects, transact, clock, turn, told, written, all, place, open,
    get mail() { return mail; },
    put: (id, text) => objects.put(key(id), text),
    text: (id) => new TextDecoder().decode(objects.get(key(id)).body),
    erase: (id) => (rows.remove([`row-${id}`], (stamp += 1)), objects.delete(key(id))),
    async make(id, path, text) { await objects.put(key(id), text); place(id, path); },
    messages: (id) => all("SELECT * FROM ws_mail_messages WHERE note_id = ? ORDER BY at, id", id),
    threads: (id) => all("SELECT * FROM ws_mail_threads WHERE note_id = ? ORDER BY last_at, id", id),
    check() {
      const differences = [];
      let cursor = null;
      do {
        const page = mail.check({ scope: "private", cursor });
        differences.push(...page.differences);
        cursor = page.next;
      } while (cursor !== null);
      return differences;
    },
  };
}
