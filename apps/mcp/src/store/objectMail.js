/**
 * A note's mail, asked of the workspace object that holds the note (`workspaceStore/mailOps.js`), for a session that
 * reads that object (`objectReader`). `null` where it does not; each call answers `null` where the object did not
 * serve it (not its home, failing, or behind a narrowing change), and the caller reads the note as before. Nothing
 * here asks the control plane.
 */
import { objectReader } from "./objectLookup.js";

/**
 * @param {Parameters<typeof objectReader>[0]} options
 * @returns {{since: (path: string, name: string, readThrough: string|null) => Promise<object|null>, wait: (path: string, ask: {from: string, to: string, since: string, seconds: number}) => Promise<object|null>} | null}
 */
export function objectFirstMail(options) {
  const reader = objectReader(options);
  if (reader === null || typeof reader.client?.mail?.since !== "function") return null;
  const { client, judged, settledBehind, log, workspaceId } = reader;
  const served = (answer) => (answer?.served === true && !settledBehind(answer) ? answer : null);
  return {
    async urgent(path, fields) {
      if (typeof client.mail.urgent !== "function") return null;
      try {
        return served(await client.mail.urgent({ ...fields, path, ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "urgent", error: error?.name ?? "Error" });
        return null;
      }
    },
    /** Stage a line a person sends from their own connection (`workspaceStore/personLines.js`); never throws. */
    async person(path, { sender, at }) {
      if (typeof client.mail.person !== "function") return null;
      try {
        return served(await client.mail.person({ sender, at, path, ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "person", error: error?.name ?? "Error" });
        return null;
      }
    },
    async since(path, name, readThrough) {
      try {
        return served(await client.mail.since({ path, name, readThrough: readThrough ?? null, ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "since", error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * The threads in some mail folders (`<folder>/mail/`), open ones only unless `all`: `{notes, truncated}`, a note
     * this reader may not open as `path: null` with nothing it says (Q5); null where unserved. `prefixes: null` reads
     * every mail folder (`mailThreadsOp.js` `mailFoldersOf`, archived mail left out). `counts`: each note's thread
     * counts and size in place of its threads (`mailThreadsOp.js` `threadCounts`).
     */
    async threads(prefixes, { all = false, counts = false } = {}) {
      if (typeof client.mail.threads !== "function") return null;
      try {
        const where = prefixes === null ? { every: true } : { prefixes };
        const answer = served(await client.mail.threads({ ...where, ...(all === true ? { all: true } : {}), ...(counts === true ? { counts: true } : {}), ...judged }));
        return answer === null ? null : { notes: Array.isArray(answer.notes) ? answer.notes : [], truncated: answer.truncated === true };
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "threads", error: error?.name ?? "Error" });
        return null;
      }
    },
    /** How a bot's line in agent mail was filed (`workspaceStore/mailRefusals.js`); never throws. */
    async filed(path, { sender, client: clientId = null, outcome, unnamed = false, unbound = false }) {
      if (typeof client.mail.filed !== "function") return null;
      try {
        // `unnamed`/`unbound`: the agent mail v2 dry run's flags (`tools/notes/mailReaders.js`), sent only when set.
        return served(await client.mail.filed({ path, sender, client: clientId, outcome, ...(unnamed ? { unnamed: true } : {}), ...(unbound ? { unbound: true } : {}), ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "filed", error: error?.name ?? "Error" });
        return null;
      }
    },
    /** Each bot's lines in some mail folders (all agent mail when `prefixes` is null) since `since` (ms), filed and refused: `[{path, sender, client, …}]`, or null. */
    async tally(prefixes, since) {
      if (typeof client.mail.tally !== "function") return null;
      try {
        const answer = served(await client.mail.tally({ ...(prefixes === null ? {} : { prefixes }), since, ...judged }));
        return answer === null ? null : Array.isArray(answer.rows) ? answer.rows : [];
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "tally", error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * Whether each name a line goes to can open the note and when it last checked in (`workspaceStore/mailReaders.js`):
     * `[{name, kind, sees, lastCheck}]`, or null where unserved or the note is not this reader's to see.
     */
    async readers(path, names) {
      if (typeof client.mail.readers !== "function") return null;
      try {
        const answer = served(await client.mail.readers({ path, names, ...judged }));
        return answer?.found === true && Array.isArray(answer.readers) ? answer.readers : null;
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "readers", error: error?.name ?? "Error" });
        return null;
      }
    },
    /** What one bot owes by its mail name, in notes this reader may see: `{count, unread}`, or null where unserved. */
    async waiting(bot) {
      if (typeof client.mail.waiting !== "function") return null;
      try {
        const answer = served(await client.mail.waiting({ bot, ...judged }));
        return answer === null ? null : { count: Number(answer.count) || 0, unread: Number(answer.unread) || 0 };
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "waiting", error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * A send's key (`workspaceStore/mailSendKeys.js`): with no `at`, the send kept for it, `{at, answer, times}` or null
     * when none; with `at` (and `answer` once it landed), keeps the send and answers true. Null where unserved.
     */
    async key(path, { sender, key, at, answer }) {
      if (typeof client.mail.key !== "function") return null;
      try {
        const answered = served(await client.mail.key({ path, sender, key, ...(at === undefined ? {} : { at }), ...(typeof answer === "string" ? { answer } : {}), ...judged }));
        if (answered === null || answered.found === false) return null;
        return at === undefined ? { sent: answered.sent ?? null } : { kept: answered.kept === true };
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "key", error: error?.name ?? "Error" });
        return null;
      }
    },
    /** A bot pair note takes over its old halves (`workspaceStore/mailAdopt.js`): `{ok, moved}` or `{ok: false, reason}`, null unserved. */
    async adopt(path, from, { threads = null, rest = true } = {}) {
      if (typeof client.mail.adopt !== "function") return null;
      try {
        return served(await client.mail.adopt({ path, from, ...(threads === null ? {} : { threads, rest }), ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "adopt", error: error?.name ?? "Error" });
        return null;
      }
    },
    async wait(path, { from, to, since, seconds }) {
      try {
        return served(await client.mail.wait({ path, from, to, since, timeoutMs: Math.round(seconds * 1000), ...judged }));
      } catch (error) {
        log("workspace_object_mail_failed", { workspaceId, op: "wait", error: error?.name ?? "Error" });
        return null;
      }
    },
  };
}
