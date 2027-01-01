/**
 * One signal per sender's type and key. Each interested app gets a separate tell, so only a failed listener retries.
 * Keep the signal for deduplication even when nobody listens. Only the object's alarm calls a listener.
 */
import { record } from "../../../../packages/sdk/declare.js";
import { appsOff } from "../workspaceStore/appsOff.js";

const KEEP = 30 * 24 * 60 * 60 * 1000;
const RETRY = 5 * 60 * 1000;
const BATCH = 50;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_app_signals (id TEXT PRIMARY KEY, type TEXT NOT NULL, key TEXT NOT NULL, about TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(type, key))",
  "CREATE INDEX IF NOT EXISTS ws_app_signals_at ON ws_app_signals(at)",
  "CREATE TABLE IF NOT EXISTS ws_app_signal_tells (id TEXT NOT NULL REFERENCES ws_app_signals(id) ON DELETE CASCADE, app TEXT NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL, PRIMARY KEY(id, app))",
  "CREATE INDEX IF NOT EXISTS ws_app_signal_tells_due ON ws_app_signal_tells(due)",
];

const noteId = (value) => typeof value === "string" && /^[A-Za-z0-9-]{1,128}$/.test(value);

// Snapshot only own data properties, so a getter can't substitute words between validation and storage.
function read(signal, said) {
  const { about, data, key } = record(said, ["about", "data", "key"]);
  const notes = record(data, Object.keys(signal.data));
  if (!noteId(about) || !Object.values(notes).every(noteId) || typeof key !== "string" || !key.length || key.length > 200) {
    throw new TypeError("Invalid signal");
  }
  return { about, data: notes, key };
}

// A listener can put arbitrary text in an error's name, too. Only log known codes.
const ERRORS = new Set([
  "Error", "TypeError", "SyntaxError", "ReferenceError", "URIError", "RangeError", "EvalError", "AggregateError",
  "AbortError", "TimeoutError", "DataError", "InvalidStateError", "NotFoundError", "NetworkError", "DataCloneError",
  "InvalidAccessError", "NotAllowedError", "NotSupportedError", "OperationError", "QuotaExceededError", "SecurityError",
]);
function reasonOf(error) {
  try {
    const name = error?.name;
    if (ERRORS.has(name)) return name;
  } catch {
    // The thrown value need not be an Error.
  }
  return "Error";
}

export function objectSignals({ sql, rows }, given, apps, of, log) {
  for (const statement of SCHEMA) sql.exec(statement);
  const switches = appsOff(sql);
  const listeners = new Map();
  // A pending tell can outlive its sender.
  for (const app of apps) {
    for (const { id } of app.listens ?? []) {
      if (!listeners.has(id)) listeners.set(id, new Map());
      listeners.get(id).set(app.id, id);
    }
  }
  // Index by every name to handle a signal sent just before a rename. Each app hears one name it declared.
  for (const { emits = [] } of apps) {
    for (const { id, was = [] } of emits) {
      const names = [id, ...was];
      const hearing = new Map();
      for (const app of apps) {
        const heardAs = names.find((name) => app.listens?.some((listen) => listen.id === name));
        if (heardAs) hearing.set(app.id, heardAs);
      }
      for (const name of names) listeners.set(name, hearing);
    }
  }

  let telling = false;
  function events(sender, emits) {
    return Object.freeze({
      emit(type, said) {
        if (telling) throw new TypeError("Cannot send a signal while hearing one");
        const signal = emits.find((item) => item.id === type);
        if (!signal) throw new TypeError("Undeclared signal");
        const { about, data, key } = read(signal, said);
        if (!switches.isOn(sender) || ![about, ...Object.values(data)].every((note) => rows.byNoteId(note))) return false;
        const at = Date.now();
        const kept = given.together(() => {
          // A rename preserves the old keys, even across a restart. An expired key can be reused before cleanup runs.
          for (const name of [type, ...(signal.was ?? [])]) {
            const prior = sql.exec("SELECT id, at FROM ws_app_signals WHERE type = ? AND key = ?", name, key).toArray()[0];
            if (!prior) continue;
            if (prior.at + KEEP > at) return false;
            sql.exec("DELETE FROM ws_app_signals WHERE id = ?", prior.id);
          }
          const id = crypto.randomUUID();
          sql.exec("INSERT INTO ws_app_signals (id, type, key, about, data, at) VALUES (?, ?, ?, ?, ?, ?)", id, type, key, about, JSON.stringify(data), at);
          for (const app of listeners.get(type).keys()) {
            if (switches.isOn(app)) sql.exec("INSERT INTO ws_app_signal_tells (id, app, due, tries) VALUES (?, ?, ?, 0)", id, app, at);
          }
          return true;
        });
        if (kept) given.arm("signals");
        return kept;
      },
    });
  }

  async function tell({ id, type, at, about, data, app, tries }) {
    const heardAs = listeners.get(type)?.get(app);
    if (heardAs && at + KEEP > Date.now() && switches.isOn(app) && switches.onSince(app) <= at) {
      const event = Object.freeze({ id, type: heardAs, created: at, about, data: Object.freeze(JSON.parse(data)) });
      try {
        telling = true;
        await of(app).heard(event);
      } catch (error) {
        const reason = reasonOf(error);
        log({ event: "app_signal_failed", app, reason });
        if (tries + 1 < 8) {
          const due = Date.now() + RETRY * 2 ** tries;
          sql.exec("UPDATE ws_app_signal_tells SET due = ?, tries = tries + 1 WHERE id = ? AND app = ?", due, id, app);
          return;
        }
        log({ event: "app_signal_dropped", app, reason });
      } finally {
        telling = false;
      }
    }
    sql.exec("DELETE FROM ws_app_signal_tells WHERE id = ? AND app = ?", id, app);
  }

  let running = false;
  return {
    events,
    wake() {
      const due = sql.exec("SELECT MIN(due) AS due FROM ws_app_signal_tells").toArray()[0].due;
      if (due !== null) return due;
      const at = sql.exec("SELECT MIN(at) AS at FROM ws_app_signals").toArray()[0].at;
      return at === null ? null : at + KEEP;
    },
    async run() {
      if (running) return;
      running = true;
      try {
        const now = Date.now();
        // Bound cleanup too. Any remainder is already due on the next alarm.
        sql.exec("DELETE FROM ws_app_signals WHERE id IN (SELECT id FROM ws_app_signals WHERE at <= ? ORDER BY at LIMIT ?)", now - KEEP, BATCH);
        const waiting = sql.exec(`SELECT s.id, s.type, s.at, s.about, s.data, t.app, t.tries
          FROM ws_app_signal_tells t JOIN ws_app_signals s ON s.id = t.id
          WHERE t.due <= ? ORDER BY t.due, t.rowid LIMIT ?`, now, BATCH).toArray();
        for (const delivery of waiting) await tell(delivery);
      } finally {
        running = false;
      }
    },
  };
}
