/**
 * One workspace with two people's bots, for the tests of what Tex asks about a bot (`texBotDoor`, `planModelDoor`,
 * `botMoveWork`): the gateway's own reads and writes over a memory store, with the control plane and the object that
 * keeps a connection's bots as stubs. Every value is synthetic.
 */
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

export const WS = "ws_nora";
export const NORA = "user_nora";
export const KIM = "user_kim";
/** Who this person is a member with: of their own workspace alone, or of our own team as well (`editsPinnedContext`). */
export const ANYONE = Object.freeze([Object.freeze({ workspaceId: WS, slug: "nora", role: "owner", kind: "personal" })]);
export const OURS = Object.freeze([...ANYONE, Object.freeze({ workspaceId: "ws_pinned", slug: "context-lc", role: "editor", kind: "shared" })]);
const KEYS = { current: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } };

/** A bot's card, with `lines` over the usual ones. */
export function card({ owner = "nora", name = "ledger", holder = "Ledger", ...lines } = {}) {
  const all = { holder, kind: "agent", bot: "grok", belongs_to: `"@${owner}"`, mail_name: name, runs_on: "cloudflare", harness: "claude-code", system: "tex", ...lines };
  return `---\n${Object.entries(all).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n\nKeeps the books.\n`;
}

/** The session a client's grant resolves to: Nora's own texting grant unless `over` says otherwise. */
export function sessionOf(over = {}) {
  return {
    workspaceId: WS,
    workspaceSlug: "nora",
    workspaceKind: "personal",
    role: "owner",
    scope: "private",
    scopes: ["context:read", "context:write", "context:private"],
    grantId: "grant_nora",
    actorUserId: NORA,
    actorClientId: "context_texts",
    accessToken: `cat_${"a".repeat(64)}`,
    workspaces: OURS,
    flags: [],
    ...over,
  };
}
/** A run of Nora's `bot`, on that run's own grant. */
export const runOf = (bot, over = {}) => sessionOf({ actorClientId: `context_bot_runner_${bot}`, grantId: `grant_run_${bot}`, scope: "team", scopes: ["context:read", "context:write"], ...over });

/** A helper of `bot`'s, on the grant the control plane marked as one. */
export const helperOf = (bot, over = {}) => runOf(bot, { actorClientId: `context_bot_runner_${bot}.helper`, grantId: `grant_helper_${bot}`, ...over });

export async function world({ notes = {}, bots = [] } = {}) {
  const base = createMemoryStore();
  const files = {
    "bots/nora/ledger/about.md": card(),
    "bots/kim/money/about.md": card({ owner: "kim", name: "money", holder: "Money" }),
    ...notes,
  };
  for (const [path, text] of Object.entries(files)) if (text !== null) await base.put(path, text);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }, { prefix: "tex", visibility: "private" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  const served = store.treeFacts;
  let listings = 0;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: ["areas"] } : served(request));
  store.treeEntries = async () => {
    listings += 1;
    return (await base.list({})).objects;
  };
  store.noteIdAt = async (path) => `id:${path}`;
  store.encryptionKey = KEYS;
  store.objectReading = {
    home: "object",
    scope: "private",
    names: [],
    client: { mail: { bound: async () => ({ served: true, bots }) } },
  };
  /** The store as `session` holds it: who acts is the session's, and its handle the one given. */
  const as = (session, name = "@nora") => {
    store.actor = { workspaceId: session.workspaceId, workspaceKind: session.workspaceKind, role: session.role, userId: session.actorUserId, clientId: session.actorClientId, grantId: session.grantId, name };
    store.objectReading.workspaceId = session.workspaceId;
    return store;
  };
  const read = async (path) => (await store.get(path))?.text();
  return { base, store, as, read, listings: () => listings };
}

/** Everything `console.log` was given while `work` ran, and its answer. */
export async function logged(work) {
  const lines = [];
  const original = console.log;
  console.log = (...line) => lines.push(line.map(String).join(" "));
  try {
    return { answer: await work(), lines };
  } finally {
    console.log = original;
  }
}
