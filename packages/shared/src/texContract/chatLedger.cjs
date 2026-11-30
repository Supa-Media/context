/**
 * Where a chat's ledger is and the writer that appends to it, which both Tex's turns (`agent/ledger.js`, which
 * re-exports these) and the gateway's own routes (`machines/jobRoutes.js`, a computer part's steps) write through.
 * The rows are kept by Context's Tex store (`apps/mcp/src/texStore/ledger.js`); what an entry says is Tex's
 * (`agent/ledger.js`). Pure: the ledger itself is handed in.
 */

const { TEXTS_GROUP_CLIENT_ID } = require("./groupSession.cjs");
const { ONE_TO_ONE_CHAT } = require("./texStoreNames.cjs");

const GROUP_KEY = /^[0-9a-f]{64}$/;

/**
 * The ledgers in one owner's Tex object (`{person: workspaceId}` or `{chat: groupKey}`, as `ledgerPlace` names it),
 * from a store opener by owner name (`texStoreWire.cjs` `gatewayTexStoreWith`), or null when it names none or the
 * opener has no object: `{append(chat, entries), read(chat, options), chats()}`.
 */
function ledgerIn(storeOf, owner) {
  const name = owner?.person ? `person:${owner.person}` : owner?.chat ? `chat:${owner.chat}` : null;
  if (name === null) return null;
  const store = storeOf(name);
  return store?.ledger ?? null;
}

/**
 * A writer for one chat that never throws and keeps the order it was given:
 * `write(entries)` queues them, `flush()` waits for every write so far. A
 * write that failed is logged by count and kind, never its words.
 */
function ledgerWriter(ledger, chat) {
  if (ledger === null || typeof chat !== "string" || chat === "") return null;
  let chain = Promise.resolve();
  const write = (entries) => {
    const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
    if (list.length === 0) return chain;
    chain = chain.then(async () => {
      for (let at = 0; at < list.length; at += 100) {
        try {
          await ledger.append(chat, list.slice(at, at + 100));
        } catch (error) {
          console.log(JSON.stringify({ event: "ledger_write_failed", count: list.length, kinds: [...new Set(list.map((entry) => entry.kind))], reason: String(error?.name ?? "error").slice(0, 40) }));
        }
      }
    });
    return chain;
  };
  return { write, flush: () => chain };
}

/**
 * Whose ledger a session's turn writes and under which chat: a group's when
 * the grant names one (`chat:<groupKey>`, chat = the group key), the person's
 * own one-to-one chat on their personal workspace (`person:<workspaceId>`,
 * chat `texts`), otherwise none.
 */
function ledgerPlace(session) {
  if (typeof session?.texChatId === "string" && GROUP_KEY.test(session.texChatId)) return { owner: { chat: session.texChatId }, chat: session.texChatId };
  // A group grant that names no chat keeps none: never the person's own one-to-one ledger, which a group's words must not reach.
  if (session?.actorClientId === TEXTS_GROUP_CLIENT_ID) return null;
  if (session?.workspaceKind === "personal" && typeof session.workspaceId === "string" && session.workspaceId !== "") return { owner: { person: session.workspaceId }, chat: ONE_TO_ONE_CHAT };
  return null;
}

/**
 * The writer for the ledger of the chat a session's turn is in, through the
 * turn's own store (`store/texRouting.js` `texLedger`), or null when the
 * session keeps none (the app, a shared workspace's own connection).
 */
function storeLedger(store, session) {
  const place = ledgerPlace(session);
  if (place === null || typeof store?.texLedger !== "function") return null;
  return ledgerWriter(store.texLedger(place.owner.chat ?? null), place.chat);
}

/**
 * A writer that marks every entry with the background job whose turn wrote it
 * (`jobId`, `jobTitle`), so the chat's one record says which work was a job's
 * (the owner, 2026-11-02: sub-agent work "in the chat's history, tagged").
 * `job` entries keep their own `job` field; this never replaces it.
 */
function jobTagged(writer, job) {
  if (writer === null || !job || typeof job.id !== "string") return writer;
  const tag = { jobId: job.id, ...(typeof job.title === "string" && job.title ? { jobTitle: job.title } : {}) };
  return {
    ...writer,
    write: (entries) => writer.write((Array.isArray(entries) ? entries : [entries]).filter(Boolean).map((entry) => ({ ...entry, ...tag }))),
    flush: () => writer.flush(),
  };
}

module.exports = { ONE_TO_ONE_CHAT, ledgerIn, ledgerWriter, ledgerPlace, storeLedger, jobTagged };
