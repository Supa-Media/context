/**
 * The Durable Object that keeps one bot's chats: what was said to it and by it, in one ledger (SUPA-367;
 * `docs/decisions/app-and-console/one-kind-of-bot.md`). One object per bot, named by its workspace and its id
 * (`bot:<workspaceId>:<botId>`), never the shared workspace's own object and never a person's Tex.
 *
 * It answers the same calls as a Tex store (`texStore/wire.js` `serveTexStore`) over the same tables, with fewer
 * parts: no alarms, no page, no kept prompt pieces and nothing to move in from, so those calls are unknown here.
 *
 * Reached only through this gateway's stub (`texStoreWire.cjs` `texStoreStubWith`), which names the owner on every
 * call. The gateway has already checked that the bot is the caller's workspace's (`store/texRouting.js`) and that the
 * caller may use it; nothing here decides access. As a last check the object answers one owner only: the one it is
 * named for, and the first it was called with.
 */

import { allOrNone, texObjects } from "./texStore/objects.js";
import { texLedger } from "./texStore/ledger.js";
import { serveTexStore } from "./texStore/wire.js";
import wire from "../../../packages/shared/src/texContract/texStoreWire.cjs";

const { OWNER_HEADER, botOf, placedName } = wire;
const SCHEMA = "CREATE TABLE IF NOT EXISTS bot_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)";

const refuse = (error) => Response.json({ error }, { status: 400 });

export class BotStore {
  /**
   * @param {object} state the Durable Object's state (`storage.sql`, `id`)
   * @param {object} env the Worker's bindings, unused
   * @param {{now?: () => number}} [options]
   */
  constructor(state, env, { now = Date.now } = {}) {
    this.state = state;
    this.now = now;
    this.objects = null;
  }

  /** The store and its ledger, built on first use. */
  ready() {
    if (this.objects !== null) return this.objects;
    const sql = this.state.storage.sql;
    sql.exec(SCHEMA);
    this.objects = texObjects(sql, { now: this.now, together: allOrNone(this.state.storage) });
    this.objects.ledger = texLedger(sql, { now: this.now });
    return this.objects;
  }

  /** Whether this object is `owner`'s: a bot, the one the object is named for, and the first it was called with. */
  belongsTo(owner) {
    if (botOf(owner) === null) return false;
    const name = this.state.id?.name;
    if (typeof name === "string" && name !== "" && name !== placedName(owner)) return false;
    const sql = this.state.storage.sql;
    const pinned = sql.exec("SELECT v FROM bot_place WHERE k = 'owner'").toArray()[0]?.v;
    if (pinned === undefined) sql.exec("INSERT INTO bot_place (k, v) VALUES ('owner', ?)", owner);
    return pinned === undefined || pinned === owner;
  }

  async fetch(request) {
    const objects = this.ready();
    if (!this.belongsTo(request.headers.get(OWNER_HEADER))) return refuse("not_this_object");
    return await serveTexStore(objects, request);
  }
}
