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
    async filed(path, { sender, client: clientId = null, outcome }) {
      if (typeof client.mail.filed !== "function") return null;
      try {
        return served(await client.mail.filed({ path, sender, client: clientId, outcome, ...judged }));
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
