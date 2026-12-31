/**
 * What an app may use of one workspace for work that follows a save, or a pass its owner asked for (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). It has no caller to answer for: the save's own checks have
 * run, or the pass is the owner's. For work done as somebody, with their access, an app gets `callerNotes.js`.
 *
 *  - `workspace`, `name` and `writer`: the workspace's id and its name, and what the connection calls itself.
 *    `batch`: how many notes one pass may write.
 *  - `properties(paths)`: `[{path, sealed, properties}]` for the ones that are there, `properties` null where the front
 *    matter can't be read. Null where the object refuses. `asks` is false where this workspace has no object to ask. An
 *    app's own questions (`bindings/facts.js`) are its binding's to hand over, by name: it never asks the object itself.
 *  - `folderFor(job)`: the folder that does a job here, or null.
 *  - `get(path)` as the store has it; `current(path)`: `{text, etag}` as the editing history has it, or null.
 *  - `replace(path, etag, text)`: a save over exactly that version, shown to whoever has the note open.
 *  - `beside(target, path or tier)`: a new file seen as the note it sits by, never more widely, or null where that can't be. It
 *    answers `{mayCopy(candidate), create(text)}`: whether the writer may copy that one's words into it, and a save that
 *    answers false where something is there. It needs `access`, as `judges` says.
 *  - `writerFor(path, {as, mailbox})`: the bot writing there, else the person, or null; `actorAt(path)`: the same as an
 *    activity line shows it.
 *  - `later(work)`: kept running behind the answer. `timed(name, run)`: one step in the call's trace. `said(event,
 *    fields)`: one log line, for counts and never a path or a word of a note.
 *
 * `access` is `{scope, rules, overrides}`, the binding's to give. An app never sees it.
 */

import { readDocument, eligible } from "@context/collaboration";
import { isEncryptedNote } from "../encryption.js";
import { activityBot, writerActor } from "../live/activityBot.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { phase } from "../mcp/phase.js";
import { canSee, effectiveVisibility, visibilityOf } from "../privacy/engine.js";
import { persistExactVisibility } from "../privacy/state.js";
import { factJobs } from "../tree/facts.js";
import { conditionalNotes } from "./atomic.js";
import { MAX_BATCH_WRITES } from "./limits.js";

/** Whether text as stored is a sealed note's. */
export const isSealed = isEncryptedNote;

export function workspaceNotes(store, app, access = null) {
  const judges = Array.isArray(access?.rules);
  const { scope, rules, overrides } = access ?? {};
  return Object.freeze({
    workspace: store?.actor?.workspaceId,
    name: store?.actor?.workspaceSlug,
    writer: store?.actor?.name,
    asks: typeof store?.objectFacts === "function",
    writes: typeof store?.put === "function",
    judges,
    batch: MAX_BATCH_WRITES,
    async properties(paths) {
      const answer = await store?.objectFacts?.({ ask: "props", projectList: true, paths }).catch(() => null);
      if (answer?.error) return null;
      return (Array.isArray(answer?.props) ? answer.props : []).map(({ path, sealed, props }) => {
        try {
          return { path, sealed, properties: typeof props === "string" ? JSON.parse(props)?.properties ?? {} : {} };
        } catch {
          return { path, sealed, properties: null };
        }
      });
    },
    async folderFor(job) {
      const folder = (await factJobs(store).catch(() => null))?.jobs?.[job];
      return typeof folder === "string" ? folder : null;
    },
    get: (path) => store.get(path),
    async current(path) {
      const found = await readDocument(store, path);
      return typeof found?.text === "string" && eligible(path, found.text) ? found : null;
    },
    async replace(path, etag, text) {
      const saved = await conditionalNotes(store, app).replace(path, etag, text);
      await announceCommittedToPresence(store, path, saved).catch(() => null);
    },
    /** `tier` is the note's own visibility, looked up from `path` where the save didn't say. */
    beside(target, { path, tier = effectiveVisibility(path, rules, overrides) }) {
      const inherited = visibilityOf(target, rules);
      // Its folder's tier where that is the note's, else pinned private as the note is (a private note in a team folder).
      const pin = tier === "private" && inherited === "team" && store.rowAccess !== undefined;
      if (tier !== inherited && !pin) return null;
      const shown = pin ? "private" : inherited;
      return {
        // Only one the writer may see, and no narrower than the copy, so no template's words reach anyone new.
        mayCopy: (candidate) => canSee(candidate, scope, rules, overrides) && (shown !== "team" || visibilityOf(candidate, rules) === "team"),
        async create(text) {
          // Before its bytes land, as `write.js` does.
          if (pin) await persistExactVisibility(store, target, "private");
          return Boolean(await conditionalNotes(store, app).create(target, text, shown));
        },
      };
    },
    async writerFor(path, { as = null, mailbox = null } = {}) {
      const bot = await activityBot(store, { path, mailbox, as }).catch(() => null);
      const name = bot?.name ?? store?.actor?.name;
      return typeof name === "string" && name.trim() !== "" ? name.trim() : null;
    },
    actorAt: (path) => writerActor(store, { path }).catch(() => null),
    later(work) {
      if (typeof store?.defer !== "function") return;
      try {
        store.defer(work);
      } catch {
        // A host that refuses waitUntil still runs the work, unawaited.
      }
    },
    timed: (name, run) => phase(store, name, run),
    said(event, fields = {}) {
      try {
        console.log(JSON.stringify({ event, ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}), ...fields }));
      } catch {
        // Saying it never fails the save.
      }
    },
  });
}
