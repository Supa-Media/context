/**
 * Notes as the person or bot of one live session may use them, for work that has to be done in their own name: an approval
 * written into a sheet, or a step closed behind their save (SUPA-542, `docs/decisions/app-and-console/gateway-app-folders.md`).
 * A save here is the session's own tool call, so its limits, its holds and its history are the ones every call has. For
 * work inside one action, an app gets `callerNotes.js`.
 *
 *  - `workspace`: the session's workspace. `quiet`: how long the app waits, in ms, before it takes typing as paused.
 *  - `test`: whether this is a Lab test chat's turn, whose saves are not real.
 *  - `inPerson(change)`: whether this is a signed-in person's own live grant here, which may read, or with `change` true
 *    write: never a helper's session, a chat's or a test's, and never one whose store is another's.
 *  - `read(path, {stored})`: `{path, text, etag}` or null where it isn't there, isn't theirs to see, or has moved. `stored`
 *    reads the text alone, with no editing history: only for a look that writes nothing (`notes/markdownRead.js`).
 *  - `save({path, text, rows, etag, summary})`: `{saved, conflict, refused}`, one of them true: saved as asked, changed by
 *    somebody first, or refused. It throws where the call itself does.
 *  - `later(work)`: kept running behind the answer; false where this host can't, and the caller waits.
 *
 * `own` is the binding's: marks its saves carry for the gateway. An app never sees it, nor the session.
 */
import { sandboxGateOf } from "../labSandbox/policy.js";
import { DATE_QUIET_MS } from "../notes/dateStamp.js";
import { readMarkdownForGateway } from "../notes/markdownRead.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";

const wordsOf = (result) => result?.content?.[0]?.text ?? "";

export function sessionNotes(store, session, callTool, own = {}) {
  const testGate = sandboxGateOf(store?.env);
  return Object.freeze({
    workspace: session?.workspaceId,
    quiet: DATE_QUIET_MS,
    test: Boolean(session?.labSandbox) || testGate !== null,
    inPerson(change = false) {
      const actor = store?.actor;
      return Boolean(
        session?.workspaceId && actor?.workspaceId === session.workspaceId
        && session.actorUserId && actor.userId === session.actorUserId
        && session.grantId && actor.grantId === session.grantId
        && session.actorClientId && actor.clientId === session.actorClientId
        && !session.helper && !session.texChatId && !session.labSandbox && !testGate
        && hasScope(session, change ? SCOPE_WRITE : SCOPE_READ),
      );
    },
    async read(path, { stored = false } = {}) {
      const read = await (stored ? readMarkdownForGateway : readNoteForGateway)(store, session.scope, path);
      const etag = /^etag: (\S+)/.exec(wordsOf(read))?.[1];
      if (read?.isError || read?.opened?.path !== path || typeof read.opened.text !== "string" || !etag) return null;
      return { path, text: read.opened.text, etag };
    },
    async save({ path, text, rows, etag, summary }) {
      const result = await callTool(
        {
          name: "write_note",
          arguments: { path, ...(rows === undefined ? { content: text } : { rows }), expected_etag: etag, ...(summary ? { summary } : {}) },
        },
        store,
        session,
        { legacy: true, ...own },
      );
      // A change of rows answers in its own words (`tools/notes/sheetRows.js`).
      const done = rows === undefined ? `written: ${path} (etag ` : `path: ${path}\netag: `;
      const saved = Boolean(result) && !result.isError && wordsOf(result).startsWith(done);
      const conflict = !saved && /^conflict:/i.test(wordsOf(result));
      return { saved, conflict, refused: !saved && !conflict };
    },
    later(work) {
      if (typeof store?.defer !== "function") return false;
      try {
        store.defer(work);
      } catch {
        // A host that refuses waitUntil still has the work running.
      }
      return true;
    },
  });
}
