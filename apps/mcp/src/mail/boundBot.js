/**
 * Which bots this connection is in the workspace a store addresses, each with the one area it holds as `seat` (`tools/notes/botBind.js`; Dev, 2026-11-26:
 * "anything that login writes shows as Grok Bot ... instead of Cursor"). The workspace's own object keeps the bindings
 * by grant (`workspaceStore/mailBots.js`), never the control plane, so the gateway asks it once per actor, only when
 * it signs or reads mail. `[{ bot, name }]`, empty where none; a workspace whose notes are not in an object has none.
 *
 * One connection may be several bots, because some apps give all their bots one connector (2026-11-26, Grok Bot:
 * "whichever bot binds last takes over the name for all of them"), so each line names which bot speaks (`botFor`).
 */
import { objectReader } from "../store/objectLookup.js";

const asked = new WeakMap();

/** The store's object client, where its notes live in an object, or null. */
function mailClientOf(store) {
  try {
    const reader = objectReader(store?.objectReading ?? {});
    if (reader === null || typeof reader.client?.mail?.bound !== "function") return null;
    // The reader's scope and audience go with each call, as every other object call carries them.
    const mail = reader.client.mail;
    const judged = reader.judged ?? {};
    return {
      bound: (fields) => mail.bound({ ...judged, ...fields }),
      bind: typeof mail.bind === "function" ? (fields) => mail.bind({ ...judged, ...fields }) : undefined,
      unbind: typeof mail.unbind === "function" ? (fields) => mail.unbind({ ...judged, ...fields }) : undefined,
    };
  } catch {
    return null;
  }
}

const grantOf = (store) => (typeof store?.actor?.grantId === "string" && store.actor.grantId !== "" ? store.actor.grantId : null);

/**
 * A login bound before bindings moved here (kept for a day in the control plane, `botLoginsCarry.ts`), copied into
 * this workspace's object once, so no bot binds twice. Null when there is none.
 */
async function carried(store, client, grantId) {
  if (typeof store.botHooks !== "function") return null;
  const answer = await store.botHooks({ action: "carried" }).catch(() => null);
  const bot = typeof answer?.bot === "string" ? answer.bot : "";
  if (bot === "") return null;
  const name = typeof answer.name === "string" && answer.name !== "" ? answer.name : bot;
  const copied = await client.bind({ grantId, bot, name }).catch(() => null);
  return copied?.ok === true ? { bot, name } : null;
}

/**
 * The grant's bound bots for the lines an answer carries (the identity hint, the waiting count), kept a minute per
 * grant in this isolate (2026-12-06: asking the object on every fetch kept fetch's median near 340 ms). Who a mail
 * line is signed as and what a call shows as still read `boundBotsOf` afresh. A store that names no grant keeps nothing.
 */
const HELD_MS = 60_000;
const HELD_MAX = 5_000;
const heldBound = new Map();

export async function boundBotsHeld(store) {
  const workspace = store?.actor?.workspaceId;
  const grant = store?.actor?.grantId;
  if (typeof workspace !== "string" || workspace === "" || typeof grant !== "string" || grant === "") return boundBotsOf(store).catch(() => []);
  const key = `${workspace}:${grant}`;
  const now = Date.now();
  const kept = heldBound.get(key);
  if (kept !== undefined && now - kept.at < HELD_MS) return kept.bots;
  const bots = await boundBotsOf(store).catch(() => []);
  if (heldBound.size >= HELD_MAX) heldBound.clear();
  heldBound.set(key, { bots, at: now });
  return bots;
}

/**
 * The binding a check-in reuses behind flag `mcp.orient-bound-held`: the one kept a minute, but never a kept "bound as
 * none". That can be a read that failed, or a login bound a moment ago, and would refuse a bot its own mail for a minute.
 */
export async function boundBotsForCheck(store) {
  const bots = await boundBotsHeld(store);
  return bots.length > 0 ? bots : boundBotsOf(store);
}

export function boundBotsOf(store) {
  const actor = store?.actor;
  if (actor === null || typeof actor !== "object") return Promise.resolve([]);
  const held = asked.get(actor);
  if (held !== undefined) return held;
  const client = mailClientOf(store);
  const grantId = grantOf(store);
  const work =
    client === null || grantId === null
      ? Promise.resolve([])
      : Promise.resolve()
          .then(() => client.bound({ grantId }))
          .then(async (answer) => {
            if (answer?.served !== true) return [];
            const bots = (Array.isArray(answer.bots) ? answer.bots : []).flatMap((each) =>
              typeof each?.bot === "string" && each.bot !== ""
                ? [{ bot: each.bot, name: typeof each.name === "string" && each.name !== "" ? each.name : each.bot, ...(typeof each.seat === "string" && each.seat !== "" ? { seat: each.seat } : {}) }]
                : [],
            );
            if (bots.length > 0) return bots;
            const copied = await carried(store, client, grantId);
            return copied === null ? [] : [copied];
          })
          .catch(() => []);
  asked.set(actor, work);
  return work;
}

/**
 * The mail names a path in the bots folder could be its bot's: `bots/<owner>/<bot>/...` gives `<bot>-<owner>` then
 * `<bot>`, the older `bots/<bot>/...` gives `<bot>`; empty elsewhere. A card's own mail name can differ from its
 * folder's (`bots/seyi/poke` signs `poke-seyi`), so these only ever pick among bots the connection is bound as.
 */
function folderBots(path) {
  const match = typeof path === "string" ? /(?:^|\/)bots\/([a-z0-9][a-z0-9-]{0,39})\/(?:([a-z0-9][a-z0-9-]{0,39})\/)?/.exec(path) : null;
  if (match === null) return [];
  return match[2] && !["mail", "helpers", "routines"].includes(match[2]) ? [`${match[2]}-${match[1]}`, match[2]] : [match[1]];
}

/**
 * Which of a connection's bound `bots` speaks on `path`: `{bot}` (`{ bot, name }`), `{none: true}` where it is bound
 * as none, or `{error}`. In order: the bot it names (`as`, or the name its mailbox joined as), the bot whose folder the
 * note is in, its one bot. A connection bound as several that names none, outside their folders, is asked which.
 */
export function botFor(bots, { path = null, named = null } = {}) {
  if (!Array.isArray(bots) || bots.length === 0) return { none: true };
  const list = bots.map((each) => each.bot).join(", ");
  if (typeof named === "string" && named !== "") {
    const found = bots.find((each) => each.bot === named);
    return found === undefined ? { error: `this connection is bound here as ${list}, not "${named}". Pass as: one of those` } : { bot: found };
  }
  const own = folderBots(path).map((name) => bots.find((each) => each.bot === name)).find((each) => each !== undefined);
  if (own !== undefined) return { bot: own };
  if (bots.length === 1) return { bot: bots[0] };
  return { error: `this connection is bound here as several bots (${list}), so say which one this is: pass as: "<bot>" with the mail` };
}

/**
 * Binds this store's own connection as `bot` here. `{ok: true, logins}` (the other connections bound as `bot`, its
 * earlier logins) or `{error}`, in words a person can act on.
 */
export async function bindBot(store, { bot, name, drop = [] }) {
  const client = mailClientOf(store);
  const grantId = grantOf(store);
  if (client === null || grantId === null || typeof client.bind !== "function") {
    return { error: "this workspace can't hold bot logins yet" };
  }
  const answer = await client.bind({ grantId, bot, name, ...(drop.length > 0 ? { drop } : {}) }).catch(() => null);
  if (answer === null || answer.served !== true) return { error: "the workspace could not be reached. Wait a moment" };
  if (answer.ok !== true) return { error: typeof answer.error === "string" ? answer.error : "no answer" };
  // Asked again next time, so the answer holds every bot this connection is, the new one with them.
  asked.delete(store.actor);
  heldBound.delete(`${store.actor.workspaceId}:${grantId}`);
  const logins = Array.isArray(answer.logins) ? answer.logins.filter((each) => typeof each === "string" && each !== "").slice(0, 20) : [];
  return { ok: true, logins };
}

/**
 * Stops this store's own connection being `bots` here, or every bot it is when `bots` is left out: `{ok: true,
 * dropped}` (the mail names it stopped being) or `{error}`. The connection is then its own person again, as it was
 * before it bound (`tools/notes/botUnbind.js`).
 */
export async function unbindBots(store, bots) {
  const client = mailClientOf(store);
  const grantId = grantOf(store);
  if (client === null || grantId === null || typeof client.unbind !== "function") return { error: "this workspace holds no bot logins" };
  const answer = await client.unbind({ grantId, ...(bots === undefined ? {} : { bots }) }).catch(() => null);
  if (answer === null || answer.served !== true) return { error: "the workspace could not be reached. Wait a moment" };
  if (answer.ok !== true) return { error: typeof answer.error === "string" ? answer.error : "no answer" };
  asked.delete(store.actor);
  const workspace = store?.actor?.workspaceId;
  if (typeof workspace === "string") heldBound.delete(`${workspace}:${grantId}`);
  return { ok: true, dropped: Array.isArray(answer.dropped) ? answer.dropped.filter((each) => typeof each === "string") : [] };
}

/** A seat's name in mail: its folder's last part, as a mail name (`areas/operations` → "operations"). */
export function seatMailName(seat) {
  const last = String(seat ?? "").split("/").filter(Boolean).pop() ?? "";
  const word = last.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
  return word === "" ? null : word;
}

/**
 * Where a bot's mail with another seat is kept (Dev, 2026-11-28: "mailing the President, not Barack"): one note per
 * pair of seats, named for the writing bot's seat, so a successor in that seat carries on in the same note. A bot that
 * names a note after itself in another folder's mail (`<folder>/mail/<bot>.md`) and holds exactly one area writes in
 * `<folder>/mail/<seat>.md` instead. Null when nothing moves: a bot with no seat or several, a note named for
 * anybody else, or the bot's own seat's mail (a holder writes there under the asker's note).
 */
export function seatNoteOf(bots, path) {
  const match = typeof path === "string" ? /^(.*\/)?mail\/([a-z0-9][a-z0-9-]{0,39})\.md$/.exec(path) : null;
  if (match === null || !Array.isArray(bots)) return null;
  const folder = (match[1] ?? "").replace(/\/$/, "");
  const bot = bots.find((each) => each.bot === match[2]);
  if (bot === undefined || typeof bot.seat !== "string" || bot.seat === "" || folder === bot.seat) return null;
  const name = seatMailName(bot.seat);
  if (name === null || name === match[2]) return null;
  return { path: `${match[1] ?? ""}mail/${name}.md`, bot: bot.bot, seat: bot.seat };
}
