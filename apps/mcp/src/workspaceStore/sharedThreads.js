/**
 * SUPA-516. The workspace owns thread IDs. Mail is projected from its existing
 * source. Personal and bot request details are private to the authenticated
 * assistant, even on a shared mail thread. This module cannot send, settle an
 * obligation or mutate a project's lifecycle.
 */
import { acknowledgeThread, queueThread } from "./threadNotifications.js";
import { HOMES } from "./api.js";
import { openStore } from "./botStores.js";
import { threadSources } from "./threadMail.js";

const denied = { ok: false, code: "unavailable" };
const stale = { ok: false, code: "stale" };
const conflict = { ok: false, code: "conflict" };
const PAGE = 50;
const encode = JSON.stringify;
const same = (x, y) => x.storeId === y.storeId && x.id === y.id && x.version === y.version;
const canonical = value => JSON.stringify(value, (_, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

function journal(sql, owner) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_threads (owner TEXT, id TEXT, changed TEXT, data TEXT NOT NULL, PRIMARY KEY(owner,id))");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_threads_changed ON ws_threads(owner,changed DESC,id)");
  sql.exec("CREATE TABLE IF NOT EXISTS ws_thread_events (owner TEXT, id TEXT, seq INTEGER, data TEXT NOT NULL, PRIMARY KEY(owner,id,seq))");
  sql.exec("CREATE TABLE IF NOT EXISTS ws_thread_commands (owner TEXT, key TEXT, id TEXT, input TEXT, result TEXT NOT NULL, PRIMARY KEY(owner,key))");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_thread_receipts ON ws_thread_commands(owner,id)");
  sql.exec("CREATE TABLE IF NOT EXISTS ws_thread_sources (note TEXT, owner TEXT, id TEXT, PRIMARY KEY(note,owner,id))");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_thread_by_source ON ws_thread_sources(owner,id)");
  const rows = (query, ...params) => sql.exec(query, owner, ...params).toArray();
  return {
    get: id => rows("SELECT data FROM ws_threads WHERE owner=? AND id=?", id).map(row => JSON.parse(row.data))[0],
    list: () => rows("SELECT data FROM ws_threads WHERE owner=? ORDER BY changed DESC,id").map(row => JSON.parse(row.data)),
    events: (id, after) => rows("SELECT data FROM ws_thread_events WHERE owner=? AND id=? AND seq>? ORDER BY seq LIMIT 51", id, after).map(row => JSON.parse(row.data)),
    receipt: key => rows("SELECT * FROM ws_thread_commands WHERE owner=? AND key=?", key)[0],
    remember: (key, id, input, result) => sql.exec("INSERT INTO ws_thread_commands VALUES (?,?,?,?,?)", owner, key, id, input, encode(result)),
    put(record, entry) {
      const { ref, updatedAt } = record.thread;
      const related = [...record.dependencies, ...record.thread.sources, record.thread.project];
      for (const note of new Set(related.map(source => source?.id))) {
        if (note && note !== "texts") sql.exec("INSERT OR IGNORE INTO ws_thread_sources VALUES (?,?,?)", note, owner, ref.id);
      }
      sql.exec("INSERT OR REPLACE INTO ws_threads VALUES (?,?,?,?)", owner, ref.id, updatedAt, encode(record));
      sql.exec("INSERT INTO ws_thread_events VALUES (?,?,?,?)", owner, ref.id, entry.event.sequence, encode(entry));
    }
  };
}

function service(store, fields, judge, owner, card) {
  const { workspaceId: storeId, input, home } = fields;
  const ref = id => ({ storeId, id });
  const actor = ref(owner);
  const db = journal(store.sql, owner);
  const sources = threadSources(store, judge, storeId);
  const readable = source => !!sources.note(source);
  const isChat = source => home && same(source, ref("texts"));
  const success = (value, receipt = ref(crypto.randomUUID())) => ({ ok: true, value, receipt });

  // Every read, including replay, rechecks the actual note and all retained dependencies.
  function load(id, saved = db.get(id)) {
    const mail = sources.find(id);
    if (!saved) return mail && { thread: mail.thread, binding: mail.binding, requests: [], mail };
    const { thread, binding, dependencies } = saved;
    if ((thread.project && !readable(thread.project)) || !dependencies.every(readable)) return null;
    if (binding.view === "mail") {
      if (!mail || !saved.lineIds.every((key, index) => mail.lines[index]?.id === key)) return null;
      const added = mail.lines.length - saved.lineIds.length;
      thread.lastSequence += added;
      thread.revision += added;
      thread.title = mail.thread.title;
      thread.sources = mail.thread.sources;
      thread.state = mail.thread.state;
      thread.summary = mail.thread.summary;
      if (mail.thread.updatedAt > thread.updatedAt) thread.updatedAt = mail.thread.updatedAt;
    } else if (!isChat(binding.source)) {
      const origin = sources.find(binding.source.id + ":" + binding.source.version);
      if (!origin || !origin.lines.some(line => line.id === saved.origin.id)) return null;
    }
    return { ...saved, mail };
  }

  function history(record) {
    const { thread, binding, mail } = record;
    const entries = db.events(thread.ref.id, input.after);
    for (const [index, line] of (mail?.lines ?? []).entries()) {
      const sequence = record.lineSequences?.[index] ?? thread.lastSequence - mail.lines.length + index + 1;
      if (sequence <= input.after) continue;
      entries.push({
        event: { v: 1, eventId: line.id, sequence, thread: thread.ref, kind: "message",
          actor: ref(line.sender), audience: binding.audience, source: ref(line.id), at: new Date(line.at).toISOString() },
        line
      });
      if (entries.length > PAGE * 2) break;
    }
    return entries.sort((a, b) => a.event.sequence - b.event.sequence);
  }

  function read() {
    const { thread, q, project, offset, op } = input;
    if (thread && thread.storeId !== storeId) return denied;
    let incomplete = false;
    let records;
    if (thread) {
      const found = load(thread.id);
      if (!found) return denied;
      records = [found];
    } else {
      const { views, incomplete: partial } = input.activeOnly ? { views: [], incomplete: false } : sources.list(project);
      incomplete = partial;
      const seen = new Set();
      records = [];
      for (const saved of db.list()) {
        const id = saved.thread.ref.id;
        seen.add(id);
        const current = load(id, saved);
        if (current) records.push(current);
      }
      for (const mail of views) {
        if (!seen.has(mail.thread.ref.id)) records.push({ ...mail, mail, requests: [] });
      }
      records = records.filter(({ thread: t, mail, requests }) =>
        (!project || (t.project && same(project, t.project))) && (!q ||
          [t.title, t.summary, t.project?.id, ...t.sources.map(s => s.id), ...(mail?.lines ?? []).map(line => line.sender),
            ...requests.map(request => request.requirements)].some(word => word?.toLowerCase().includes(q.toLowerCase()))));
      records.sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt) || a.thread.ref.id.localeCompare(b.thread.ref.id));
    }
    const matching = input.forOrigin && records.flatMap(r => r.requests
      .filter(request => same(request.origin, input.forOrigin))
      .map(({ thread, requestId, ownerEpoch, revision, state }) => ({ thread, requestId, ownerEpoch, revision, state })));
    const entries = op === "history" ? history(records[0]) : [];
    const page = op === "history" ? records : records.slice(offset, offset + PAGE);
    const more = op === "history" ? entries.length > PAGE : records.length > offset + PAGE;
    const items = entries.slice(0, PAGE);
    return success({
      ...(matching ? { matching } : {}),
      threads: page.map(r => r.thread), bindings: page.map(r => r.binding), requests: page.flatMap(r => r.requests),
      events: items.map(r => r.event), versions: items.flatMap(r => r.version ? [r.version] : []),
      messages: items.flatMap(r => r.line ? [r.line] : []),
      incomplete: incomplete || more,
      ...(more ? { nextCursor: String(op === "history" ? items.at(-1).event.sequence : offset + PAGE) } : {})
    });
  }

  function create(source, title, origin, project) {
    if (source.storeId !== storeId || (project && !readable(project))) return null;
    if (!isChat(source)) {
      const mail = sources.find(source.id + ":" + source.version);
      if (!mail || !mail.lines.some(line => line.id === origin.id)) return null;
    }
    const thread = ref(crypto.randomUUID());
    return {
      thread: { ref: thread, title, summary: "", state: "open", revision: 0, lastSequence: 0, sources: [source], ...(project ? { project } : {}) },
      binding: { view: "private", source, sourceThreadId: thread.id, audience: actor, thread },
      origin, requests: [], dependencies: []
    };
  }

  function change(c) {
    const key = "cmd:" + c.commandId;
    const fingerprint = canonical(c);
    const previous = db.receipt(key);
    if (previous) {
      if (!load(previous.id)) return denied;
      return previous.input === fingerprint ? JSON.parse(previous.result) : conflict;
    }
    const at = new Date().toISOString();
    let record, request, startKey, detail;
    let kind = c.op;
    if (c.op === "start") {
      if ((input.origin && !same(c.origin, input.origin)) || c.origin.storeId !== storeId) return denied;
      startKey = "ask:" + canonical([c.origin, c.intentId]);
      const retry = db.receipt(startKey);
      if (retry) {
        if (!load(retry.id)) return denied;
        const result = JSON.parse(retry.result);
        db.remember(key, retry.id, fingerprint, result);
        return result;
      }
      const d = c.destination;
      const mailSource = fields.bot && input.origin?.storeId === storeId ? sources.originBinding(input.origin) : undefined;
      if (mailSource === null) return denied;
      record = d.mode === "reuse" ? load(d.thread.id) : create(mailSource ?? d.sourceBinding, d.title, c.origin, d.project);
      if (!record || (record.mail && !record.mail.lines.some(line => line.id === c.origin.id))) return denied;
      if (mailSource && !record.mail) (record.dependencies ??= []).push(ref(mailSource.id));
      request = { thread: record.thread.ref, requestId: crypto.randomUUID(), origin: c.origin, owner: actor, ownerEpoch: 1,
        replyTo: c.origin, revision: 1, state: "active", requirements: c.instructions, progress: "", parts: [] };
      record.requests.push(request);
      kind = "message";
      detail = { requirements: c.instructions };
    } else if (c.op === "fork") {
      const source = load(c.thread.id);
      if (!source || !isChat(c.destination)) return denied;
      if (source.thread.revision !== c.expectedRevision) return stale;
      if (!c.selected.every(r => readable(r) && source.thread.sources.some(s => same(r, s)))) return denied;
      record = create(c.destination, source.thread.title, c.thread);
      record.thread.forkedFrom = c.thread;
      record.thread.sources.push(...c.selected);
      record.dependencies.push(...c.selected, ...(source.dependencies ?? []));
      if (!isChat(source.binding.source)) record.dependencies.push(ref(source.binding.source.id));
      if (source.thread.project) record.dependencies.push(source.thread.project);
      kind = "message";
    } else {
      record = load(c.target.thread.id);
      request = record?.requests.find(r => r.requestId === c.target.requestId);
      if (!request || !same(request.owner, actor)) return denied;
      if (request.revision !== c.target.revision || request.ownerEpoch !== c.target.ownerEpoch || c.target.part) return stale;
      if (["completed", "cancelled"].includes(request.state)) return conflict;
      if (c.op === "thread_status") {
        if ((request.checklist?.revision ?? 0) !== c.expectedChecklistRevision) return stale;
        const evidence = c.items.flatMap(item => item.evidence ?? []);
        if (!evidence.every(readable)) return denied;
        record.dependencies.push(...evidence);
        request.checklist = { revision: c.expectedChecklistRevision + 1, items: c.items, updatedAt: at };
        request.progress = c.items.filter(item => item.state === "done").length + " of " + c.items.length + " done";
        detail = { checklist: request.checklist };
        kind = "checklist";
      } else {
        if (c.op === "revise" || c.op === "steer") {
          const mailSource = fields.bot && input.origin?.storeId === storeId ? sources.originBinding(input.origin) : undefined;
          if (mailSource === null) return denied;
          if (mailSource) record.dependencies.push(ref(mailSource.id));
          if (!(input.origin && same(c.source, input.origin)) && !same(c.source, request.origin) && !isChat(c.source)) {
            if (!readable(c.source)) return denied;
            record.dependencies.push(c.source);
          }
          request.requirements = c.instructions;
          detail = { requirements: c.instructions };
          kind = "correction";
        } else {
          if ((c.op === "resume" && request.state === "active") || (c.op === "pause" && request.state === "paused")) return conflict;
          request.state = c.op === "pause" ? "paused" : c.op === "cancel" ? "cancelled" : "active";
          detail = { reason: c.reason };
        }
        request.revision++;
      }
    }
    const { mail, ...saved } = record;
    saved.dependencies ??= [];
    if (card) saved.dependencies.push(ref(card));
    saved.dependencies = [...new Map(saved.dependencies.map(source => [canonical(source), source])).values()];
    const { thread } = saved;
    if (mail) {
      saved.lineIds = mail.lines.map(line => line.id);
      saved.lineSequences = mail.lines.map((_, index) => saved.lineSequences?.[index] ?? thread.lastSequence - mail.lines.length + index + 1);
    }
    thread.updatedAt = at;
    thread.revision++;
    const event = { v: 1, eventId: crypto.randomUUID(), thread: thread.ref, sequence: ++thread.lastSequence,
      at, kind, actor, source: c.source ?? c.origin ?? c.thread ?? ref(c.commandId), audience: actor,
      ...(request ? { requestId: request.requestId } : {}) };
    const notify = card && request && ["start", "revise", "steer", "pause", "cancel", "resume", "restart"].includes(c.op);
    if (notify) request.pendingEventId = event.eventId;
    if (encode(saved).length > 400000) return { ok: false, code: "budget_exhausted" };
    db.put(saved, { event, ...(detail ? { version: { eventId: event.eventId, ...detail } } : {}) });
    if (notify) queueThread(store.sql, owner, {
      bot: fields.bot, botId: card, userId: fields.userId, ticket: event.eventId, thread: thread.ref, requestId: request.requestId
    });
    const result = success({ thread, request, event }, ref(event.eventId));
    db.remember(key, thread.ref.id, fingerprint, result);
    if (startKey) db.remember(startKey, thread.ref.id, "", result);
    return result;
  }
  if (input.op === "ack") {
    if (!card || input.thread?.storeId !== storeId || !input.ticket || !load(input.thread.id)) return denied;
    const saved = db.get(input.thread.id);
    const request = saved?.requests.find(r => r.requestId === input.requestId);
    if (!request || !same(request.owner, actor)) return denied;
    if (request.pendingEventId !== input.ticket) return stale;
    delete request.pendingEventId;
    acknowledgeThread(store.sql, owner, input.thread.id, input.requestId, input.ticket);
    store.sql.exec("UPDATE ws_threads SET data=? WHERE owner=? AND id=?", encode(saved), owner, input.thread.id);
    return success({ acknowledged: true }, ref(input.ticket));
  }
  return input.op === "command" ? change(input.command) : read();
}

export function serveThreads(store, fields, judge) {
  if (store.rows.home() !== HOMES.OBJECT || !judge.member || !judge.clearance || !fields.userId || fields.audience !== "member") return denied;
  const result = store.transact(() => {
    const bot = fields.bot && openStore(store, fields, judge)?.bot;
    if (fields.bot && !bot) return denied;
    const owner = bot ? "bot:" + bot + ":" + fields.userId : "person:" + fields.userId;
    return service(store, fields, judge, owner, bot);
  });
  if (result.ok && result.value?.request?.pendingEventId === result.value?.event?.eventId &&
      result.value?.request?.pendingEventId) store.texBatch?.threadChanged?.();
  return result;
}
