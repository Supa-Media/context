/**
 * A workspace on a computer, as the store every other workspace's tools run over (SUPA-544, one storage adapter;
 * `docs/decisions/gateway-protocol/local-workspace-reach.md`). A tool reads and saves notes here by path, and each
 * read or save is one or two of the computer's own commands, asked as the person who called.
 *
 * - The computer, and the workspace object with it, decide what this person may open or change. So the rules handed to
 *   the tools hold nothing back a second time: a row that answers is one they may see.
 * - Context's own keys (`.context/`: activity, reads, the search index) name notes, and are kept nowhere: a write of
 *   one is dropped and a read finds nothing. Nor is `activity.md` kept up: it is built from them. `about` names the
 *   note a call is about, so a comment on that very file still works.
 * - No collaboration document is started (`conditionalCreate: false`): the computer keeps its own.
 * - An etag is `<row id>-<version>`, so a save lands on the row that was read or on none.
 *
 * `failure` holds what the computer refused, for a caller whose tool answered in the store's own terms, and `landed`
 * the save that went in, for one whose tool stumbled on something after it: that save is never told as a failure.
 */
import { ACTIVITY_PATH } from "../../../../packages/shared/src/activity.cjs";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isSheetPath } from "../sheets/csv.js";
import { isPlumbing, PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides } from "../privacy/engine.js";

const stored = (etag, text) => ({ etag, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const etagOf = (node) => `${node.id}-${node.version}`;

/** @param {{find: Function, open: Function, ask: Function}} mac the computer's rows, as `tools/localWorkspace.js` asks them */
export function macStore(mac, { actor, about = null, makes = false, own = false }) {
  /** Context's own writing, unless it is the very note the person asked about. */
  const ours = (key) => isPlumbing(key) || (key === ACTIVITY_PATH && key !== about);
  const overrides = new PrivacyOverrides();
  const store = {
    actor,
    failure: null,
    /** @type {{path: string, etag: string}|null} */
    landed: null,
    capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false },
    rowAccess: {
      setTier: async () => ({ ok: false, code: "FORBIDDEN" }),
      // What the computer's owner makes is private, whatever its folder, and a sheet is made by nobody else (`make`).
      inherits: (path, tier) => own && tier === "private" && isSheetPath(path),
    },

    async get(key) {
      if (key === PRIVACY_KEY) return { ...stored("rows", ""), [PRE_PARSED_RULES]: { rules: [], overrides } };
      if (ours(key)) return null;
      const node = await asked(() => mac.find(key));
      if (node === null || node.kind !== "note") return null;
      const { node: read, markdown } = await asked(() => mac.open(node.id));
      // Moved while it was being read: what is at this path now is another question.
      if (read.path !== key) return null;
      overrides.set(key, read.team === true ? "team" : "private");
      return stored(etagOf(read), markdown);
    },

    async head(key) {
      const node = ours(key) ? null : await asked(() => mac.find(key));
      return node?.kind === "note" ? { etag: etagOf(node) } : null;
    },

    /** Saves over the version that was read. With `makes`, a note where there is none: nothing is written over unread. */
    async put(key, value, { onlyIf } = {}) {
      if (ours(key)) return { etag: "not-kept" };
      if (onlyIf?.etagMatches === undefined) return await make(key, value);
      const read = /^(.+)-(\d+)$/.exec(onlyIf?.etagMatches ?? "");
      if (read === null || typeof value !== "string") throw new Error("a note on a computer is saved over the version that was read");
      const node = await asked(() => mac.find(key));
      if (node === null || node.id !== read[1]) return null;
      try {
        const saved = await mac.ask({ op: "save", id: read[1], expected: Number(read[2]), markdown: value });
        const etag = etagOf({ id: read[1], version: saved.version });
        store.landed = { path: key, etag };
        return { etag };
      } catch (error) {
        if (error?.code === "conflict") return null;
        throw failed(error);
      }
    },

    /** The computer's own earlier saves. It tells them to nobody but its owner. */
    async noteVersions(key) {
      const node = await asked(() => mac.find(key));
      if (node?.kind !== "note") return null;
      const saves = await asked(() => mac.versions({ id: node.id }));
      return {
        // A move gives the note a new version and no new words, so its newest save is what it says now.
        versions: saves.map(({ version, at, lines, characters }, place) => ({
          etag: etagOf(place === 0 ? node : { id: node.id, version }), at, lines, characters, current: place === 0,
          read: async () => (await asked(() => mac.versions({ id: node.id, revision: version }))).markdown,
        })),
      };
    },

    async delete(key) {
      if (!isPlumbing(key)) throw new Error("nothing is deleted on a computer from here");
    },

    async list({ prefix = "" } = {}) {
      if (!isPlumbing(prefix)) throw new Error("a computer's notes are listed by its own commands");
      return { objects: [], delimitedPrefixes: [], truncated: false };
    },
  };

  async function make(key, value) {
    if (!makes || typeof value !== "string" || !(isNotePath(key) || isSheetPath(key))) throw new Error("only a note or a sheet is made on a computer from here");
    if (isSheetPath(key) && !own) throw new Error("a new sheet is made by the computer's owner alone");
    try {
      const cut = key.lastIndexOf("/");
      const node = await mac.create(await mac.folder(key.slice(0, Math.max(0, cut))), key.slice(cut + 1), "note", value);
      if (isSheetPath(key)) await closed(node);
      overrides.set(key, node.team === true ? "team" : "private");
      return { etag: etagOf(node) };
    } catch (error) {
      if (error?.code === "conflict") return null;
      throw failed(error);
    }
  }
  /** A sheet of answers stays its owner's alone when its folder is shared later. One that can't be closed is not kept. */
  async function closed(node) {
    try {
      await mac.close(node.id);
    } catch (error) {
      await mac.discard(node).catch(() => {});
      throw error;
    }
  }
  function failed(error) {
    store.failure ??= error;
    return error;
  }
  async function asked(run) {
    try {
      return await run();
    } catch (error) {
      throw failed(error);
    }
  }
  return store;
}
