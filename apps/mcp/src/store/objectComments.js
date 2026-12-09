/**
 * A reader's comment items, and the comment calls around them, asked of the workspace object that keeps them
 * (`workspaceStore/serveComments.js`) at this session's own clearance (`objectReader`). `null` where the session does
 * not read that object; each method answers `null` where the object did not serve it, and a caller then says so
 * rather than guessing.
 *
 * `reader` is who is asking, from the signed-in session only (`readerOf`): never a name a client typed.
 */
import { objectReader } from "./objectLookup.js";

/** Who reads, from the session's actor (`context/identity.js` `actorFor`) and the bot its connection is bound as. */
export function readerOf(actor, bot = null) {
  const handle = typeof actor?.name === "string" && actor.name.startsWith("@") ? actor.name : null;
  return {
    ...(handle ? { handle } : {}),
    ...(Array.isArray(actor?.formerNames) && actor.formerNames.length > 0 ? { formerNames: actor.formerNames.slice(0, 5) } : {}),
    ...(typeof actor?.userId === "string" && actor.userId !== "" ? { userId: actor.userId } : {}),
    ...(typeof bot === "string" && bot !== "" ? { bot } : {}),
  };
}

/**
 * @param {Parameters<typeof objectReader>[0]} options
 * @param {{resolveHandles?: ((handles: string[]) => Promise<any>) | null}} control the control plane's read of who holds a
 *   handle, asked only for a name the object does not know yet (`gatewayHandles.ts`)
 */
export function objectFirstComments(options, { resolveHandles = null } = {}) {
  const reader = objectReader(options);
  if (reader === null || typeof reader.client?.comments !== "function") return null;
  const { client, judged, log, workspaceId } = reader;
  const ask = async (action, fields) => {
    try {
      const answer = await client.comments(action, { ...judged, ...fields });
      return answer?.served === true ? answer : null;
    } catch (error) {
      log("workspace_object_comments_failed", { workspaceId, action, error: error?.name ?? "Error" });
      return null;
    }
  };
  return {
    /**
     * `{items, counts, subscriptions}` for `reader`, or null. `filter`: all | unread | mentions | subscribed.
     * `subscriptions`: the paths of the notes `reader` subscribed to and may open.
     */
    async inbox(who, filter = "all") {
      const answer = await ask("inbox", { reader: who, filter });
      if (answer === null) return null;
      const subscriptions = Array.isArray(answer.subscriptions) ? answer.subscriptions.filter((path) => typeof path === "string") : [];
      return { items: Array.isArray(answer.items) ? answer.items : [], counts: answer.counts ?? { total: 0, unread: 0, overdue: 0 }, subscriptions };
    },
    /**
     * Whether each named person may open the note at `path`: `{found, names: [{name, kind, ok}]}`, or null. A person
     * the object does not know is asked of the control plane once and checked again.
     */
    async check(path, names) {
      let answer = await ask("check", { path, names });
      if (answer === null || answer.found !== true) return answer;
      const unknown = (answer.names ?? []).filter((each) => each.kind === "person" && each.ok !== true).map((each) => each.name);
      if (unknown.length === 0 || typeof resolveHandles !== "function") return answer;
      try {
        const asked = await resolveHandles(unknown);
        const resolved = (asked?.ok === true && Array.isArray(asked.resolved) ? asked.resolved : [])
          .filter((entry) => entry?.grantee?.kind === "user" && typeof entry.grantee.id === "string")
          .map((entry) => ({ handle: entry.handle, userId: entry.grantee.id }));
        if (resolved.length > 0) answer = (await ask("check", { path, names, resolved })) ?? answer;
      } catch (error) {
        log("workspace_object_comments_failed", { workspaceId, action: "resolve", error: error?.name ?? "Error" });
      }
      return answer;
    },
    /** Subscribe, Unsubscribe, Mute or clear for `reader`: `{found, ok}`, or null. */
    async follow(who, path, mode, thread = "") {
      return await ask("follow", { reader: who, path, mode, ...(thread ? { thread } : {}) });
    },
    /** `reader` replied or resolved in `path` (one thread, or every thread with none): `{found, answered}`, or null. */
    async answer(who, path, thread = null) {
      return await ask("answer", { reader: who, path, ...(thread ? { thread } : {}) });
    },
    /** `reader` read `path` in the app (one thread, or every one): `{found, read}`, or null. Email never repeats it. */
    async read(who, path, thread = null) {
      return await ask("read", { reader: who, path, ...(thread ? { thread } : {}) });
    },
    /**
     * Who made the mocks of the note at `path`, from the gateway's own save (`tools/notes/mockMaker.js`): `fences`
     * are new versions of its inline mocks, and with none a `.html` note was created. `{found, ok}`, or null.
     */
    async maker(path, { author, fences = null }) {
      return await ask("maker", { path, author, ...(Array.isArray(fences) ? { fences } : {}) });
    },
    /** `reader`'s own comment email: `{enabled, timeZone}` given (turned on or off), or as it is; `{ok, enabled, timeZone}`, or null. */
    async email(who, { enabled, timeZone } = {}) {
      return await ask("email", { reader: who, ...(typeof enabled === "boolean" ? { enabled } : {}), ...(typeof timeZone === "string" ? { timeZone } : {}) });
    },
  };
}
