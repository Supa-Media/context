/**
 * Mail as a read-only projection. Reuse the row writer's IDs, reply references and
 * state machine. Never copy mail text into the request journal or mark it read.
 */
import { mailRowsEnabled } from "./mailRows/switch.js";
import { MAIL_NOTES_CAP } from "./mailIndex.js";
import projectMail from "../../../../packages/shared/src/projectMail.cjs";
import { chatOf, isRecord, linesOf, rowsOf, stateAt } from "./mailRows/shapes.js";

export function threadSources(store, judge, storeId) {
  const ref = id => ({ storeId, id });
  const notes = new Map();
  function note(source) {
    if (source?.storeId !== storeId || store.rows.liveNoteIdCount(source.id) !== 1) return null;
    const row = store.rows.byNoteId(source.id);
    if (!row || row.path.startsWith(".context/") || !judge.sees(row) || (source.version && source.version !== row.etag)) return null;
    return row;
  }
  // The row writer resolves renamed originals, rotated copies and local-key
  // collisions. Use its IDs only when the source versions are still current.
  function archived(noteId) {
    if (!mailRowsEnabled(store.sql)) return [];
    const current = new Map();
    const valid = id => {
      if (current.has(id)) return current.get(id);
      const row = note(ref(id));
      const source = row && store.sql.exec("SELECT etag,home FROM ws_mail_sources WHERE note_id=?", id).toArray()[0];
      const ok = source?.home === noteId && row.storageKey === "notes/" + id + ".md" &&
        (id === noteId || isRecord(row.path)) && store.objects.head(row.storageKey)?.etag === source.etag;
      current.set(id, ok);
      return ok;
    };
    const archivedThreads = store.sql.exec("SELECT * FROM ws_mail_threads WHERE note_id=? AND archived IS NOT NULL", noteId).toArray();
    if (!archivedThreads.length || !valid(noteId)) return [];
    const views = [];
    for (const thread of archivedThreads) {
      if (!valid(thread.archived)) continue;
      const lines = store.sql.exec("SELECT * FROM ws_mail_messages WHERE thread=? ORDER BY seq", thread.id).toArray();
      if (!lines.length || !lines.every(line => line.note_id === noteId && valid(line.archived ?? noteId))) continue;
      const copies = new Set([thread.archived, ...lines.map(line => line.archived).filter(Boolean)]);
      views.push({ thread, lines, copies: [...copies].map(ref) });
    }
    return views;
  }
  function conversations(noteId) {
    if (notes.has(noteId)) return notes.get(noteId);
    const row = note(ref(noteId));
    if (!row || isRecord(row.path) || row.storageKey !== "notes/" + noteId + ".md") return [];
    const body = store.objects.get(row.storageKey, {})?.body;
    if (!body) return [];
    const folder = projectMail.projectOfMailNote(row.path);
    const about = folder && store.rows.byPath(folder + "/about.md");
    const project = about?.noteId && judge.sees(about) ? ref(about.noteId) : undefined;
    const { messages, threads } = rowsOf(linesOf(new TextDecoder().decode(body)), { noteId, chat: chatOf(row.path, noteId) });
    const grouped = new Map();
    for (const message of messages) {
      if (!grouped.has(message.thread)) grouped.set(message.thread, []);
      grouped.get(message.thread).push(message);
    }
    const all = threads.map(thread => ({ thread, lines: grouped.get(thread.id) ?? [], copies: [] }));
    all.push(...archived(noteId));
    const views = all.map(({ thread: t, lines, copies }) => {
      const state = stateAt(t, Date.now());
      const thread = ref(t.id);
      const source = ref(noteId);
      return {
        thread: {
          ref: thread, title: t.topic, summary: t.excerpt, revision: lines.length, lastSequence: lines.length,
          state: state.state === "closed" ? "archived" : "open", sources: [source, ...copies],
          ...(project ? { project } : {}), updatedAt: new Date(t.last_at).toISOString()
        },
        binding: { view: "mail", thread, source, sourceThreadId: t.id.slice(noteId.length + 1), audience: source },
        lines, waitingOn: state.waiting_on
      };
    });
    notes.set(noteId, views);
    return views;
  }

  function find(id) {
    const colon = id.indexOf(":");
    return colon < 1 ? null : conversations(id.slice(0, colon)).find(item => item.thread.ref.id === id) ?? null;
  }

  function list(project) {
    if (project) {
      const about = note(project);
      if (!about?.path.endsWith("/about.md")) return { views: [], incomplete: false };
      const source = store.rows.byPath(about.path.slice(0, -8) + "mail.md");
      const views = source?.noteId ? conversations(source.noteId) : [];
      return { views: views.filter(view => view.thread.project?.id === project.id), incomplete: false };
    }
    // Bound broad discovery at the Mail page's existing limit, after
    // authorization. Exact thread/project lookups above bypass this bound.
    if (mailRowsEnabled(store.sql)) {
      const views = [];
      let count = 0;
      let last = Number.MAX_SAFE_INTEGER;
      let key = "";
      while (true) {
        const rows = store.sql.exec(
          "SELECT last_at, note_id FROM ws_mail_notes WHERE (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT 128",
          last, key
        ).toArray();
        for (const { note_id: id } of rows) {
          const mail = conversations(id);
          if (!mail.length) continue;
          if (++count > MAIL_NOTES_CAP) return { views, incomplete: true };
          views.push(...mail);
        }
        if (rows.length < 128) break;
        last = rows.at(-1).last_at;
        key = rows.at(-1).note_id;
      }
      const filled = store.sql.exec("SELECT value FROM ws_mail_fill WHERE name='filled'").toArray().length > 0;
      return { views, incomplete: !filled };
    }
    const index = store.facts.mail({}, path => judge.sees({ path }));
    const views = [];
    for (const { path } of index.mail) {
      const row = store.rows.byPath(path);
      if (row?.noteId) views.push(...conversations(row.noteId));
    }
    return { views, incomplete: index.more || !index.complete };
  }
  function originBinding(origin) {
    const noteId = /^([A-Za-z0-9-]{1,128}):\d+(~\d+)?$/.exec(origin.id)?.[1];
    if (!noteId || origin.storeId !== storeId) return undefined;
    const mail = conversations(noteId).find(item => item.lines.some(line => line.id === origin.id));
    return mail ? { ...mail.binding.source, version: mail.binding.sourceThreadId } : null;
  }
  return { note, find, list, originBinding };
}
