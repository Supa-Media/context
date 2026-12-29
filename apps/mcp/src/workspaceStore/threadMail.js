/**
 * Mail as a read-only projection. Reuse the row writer's IDs, reply references and
 * state machine. Never copy mail text into the request journal or mark it read.
 */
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
    const views = threads.map(t => {
      const state = stateAt(t, Date.now());
      const thread = ref(t.id);
      const source = ref(noteId);
      const lines = grouped.get(t.id) ?? [];
      return {
        thread: {
          ref: thread, title: t.topic, summary: t.excerpt, revision: lines.length, lastSequence: lines.length,
          state: state.state === "closed" ? "archived" : "open", sources: [source],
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
