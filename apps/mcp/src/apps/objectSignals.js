/**
 * One signal per sender's type and key. Each interested app gets a separate tell, so only a failed listener retries.
 * Keep the signal for deduplication even when nobody listens. Only the object's alarm calls a listener.
 */
import { record } from "../../../../packages/sdk/declare.js";
import { etagHex } from "../texStore/sha256.js";
import { appsOff } from "../workspaceStore/appsOff.js";

const KEEP = 30 * 24 * 60 * 60 * 1000;
const RETRY = 5 * 60 * 1000;
const BATCH = 50;
// Match the short wait used for app sheet handovers. Even 50 stalled callbacks must leave time for other jobs.
const HEARD_MS = 300;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_app_signals (id TEXT PRIMARY KEY, type TEXT NOT NULL, key TEXT NOT NULL, about TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(type, key))",
  "CREATE INDEX IF NOT EXISTS ws_app_signals_at ON ws_app_signals(at)",
  "CREATE TABLE IF NOT EXISTS ws_app_signal_tells (id TEXT NOT NULL REFERENCES ws_app_signals(id) ON DELETE CASCADE, app TEXT NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL, heard_as TEXT NOT NULL, PRIMARY KEY(id, app))",
  "CREATE INDEX IF NOT EXISTS ws_app_signal_tells_due ON ws_app_signal_tells(due)",
  // onSince can't distinguish a switch and a save in the same millisecond. A retry has a new due time.
  ...["INSERT", "UPDATE"].map(operation => `CREATE TRIGGER IF NOT EXISTS ws_signal_off_at_${operation}
    AFTER ${operation} ON ws_app_switches WHEN NEW.is_off = 1 BEGIN
      DELETE FROM ws_app_signal_tells WHERE app = NEW.app AND id IN (SELECT id FROM ws_app_signals WHERE at = NEW.at);
    END`),
];

const noteId = (value) => typeof value === "string" && /^[A-Za-z0-9-]{1,128}$/.test(value);

// Snapshot only own data properties, so a getter can't substitute words between validation and storage.
function read(signal, said) {
  const { about, data, key } = record(said, ["about", "data", "key"]);
  const notes = record(data, Object.keys(signal.data));
  if (!noteId(about) || !Object.values(notes).every(noteId) || typeof key !== "string" || !key.length || key.length > 200) {
    throw new TypeError("Invalid signal");
  }
  // Keep only a fingerprint. JSON escapes unpaired surrogates before UTF-8 encoding.
  return { about, data: notes, key: etagHex(new TextEncoder().encode(JSON.stringify(key))) };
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
  const switches = appsOff(sql);
  for (const statement of SCHEMA) sql.exec(statement);
  const listeners = new Map();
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

  // During the call no nested emits are allowed. Across an await only the listener is busy:
  // an unrelated app can still receive a save in this same object.
  let calling = false;
  const hearing = new Map();
  // A timeout stops the alarm waiting, but cannot cancel the callback. Keep the guard until it settles.
  function guarded(app, result) {
    hearing.set(app, (hearing.get(app) ?? 0) + 1);
    return Promise.resolve(result).finally(() => {
      const left = hearing.get(app) - 1;
      if (left) hearing.set(app, left);
      else hearing.delete(app);
    });
  }

  let starting = true;
  let armAfterStart = false;
  function events(sender, emits) {
    return Object.freeze({
      emit(type, said) {
        if (calling || hearing.has(sender)) throw new TypeError("Cannot send a signal while hearing one");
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
          for (const [app, name] of listeners.get(type)) {
            if (switches.isOn(app)) sql.exec("INSERT INTO ws_app_signal_tells (id, app, due, tries, heard_as) VALUES (?, ?, ?, 0, ?)", id, app, at, name);
          }
          return true;
        });
        if (kept) {
          if (starting) armAfterStart = true;
          else given.arm("signals");
        }
        return kept;
      },
    });
  }

  async function tell({ id, type, at, about, data, app, tries, heard_as }) {
    // If the sender was removed, the listener must still declare the name it originally asked for.
    const heardAs = listeners.get(type)?.get(app) ??
      (apps.find(item => item.id === app)?.listens?.some(item => item.id === heard_as) ? heard_as : null);
    const since = switches.onSince(app);
    if (heardAs && at + KEEP > Date.now() && switches.isOn(app) && since <= at) {
      // An earlier callback in this batch could have switched this app off and on again in the same tick.
      if (since === at &&
          !sql.exec("SELECT 1 FROM ws_app_signal_tells WHERE id = ? AND app = ?", id, app).toArray().length) return;
      const event = Object.freeze({ id, type: heardAs, created: at, about, data: Object.freeze(JSON.parse(data)) });
      let timer, completion;
      try {
        calling = true;
        const result = of(app).heard(event);
        calling = false;
        if (typeof result?.then === "function") {
          const deadline = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new DOMException("Listener timed out", "TimeoutError")), HEARD_MS);
          });
          completion = guarded(app, result);
          await Promise.race([completion, deadline]);
        }
      } catch (error) {
        const reason = reasonOf(error);
        log({ event: "app_signal_failed", app, reason });
        if (tries + 1 < 8) {
          const due = Date.now() + RETRY * 2 ** tries;
          sql.exec("UPDATE ws_app_signal_tells SET due = ?, tries = tries + 1 WHERE id = ? AND app = ?", due, id, app);
          // A timed-out callback can still succeed. Cancel only its own retry, before an alarm can take it.
          completion?.then(() => {
            if (Date.now() >= due) return;
            sql.exec("DELETE FROM ws_app_signal_tells WHERE id = ? AND app = ? AND tries = ? AND due = ?", id, app, tries + 1, due);
            given.arm("signals");
          }).catch(() => {
            // A rejected callback or failed delete leaves the retry in place.
          });
          return;
        }
        log({ event: "app_signal_dropped", app, reason });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        calling = false;
      }
    }
    sql.exec("DELETE FROM ws_app_signal_tells WHERE id = ? AND app = ?", id, app);
  }

  let running = false;
  return {
    events,
    started() {
      starting = false;
      // arm calls ready() again. Let it finish assigning the store first.
      if (armAfterStart) queueMicrotask(() => given.arm("signals"));
    },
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
        const waiting = sql.exec(`SELECT s.id, s.type, s.at, s.about, s.data, t.app, t.tries, t.heard_as
          FROM ws_app_signal_tells t JOIN ws_app_signals s ON s.id = t.id
          WHERE t.due <= ? ORDER BY t.due, t.rowid LIMIT ?`, now, BATCH).toArray();
        for (const delivery of waiting) await tell(delivery);
      } finally {
        running = false;
      }
    },
  };
}
