"use strict";

/**
 * Mail to a role (agent mail v2, change 8; Seyi approved 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md` in the
 * team's workspace): a line addressed to `role:product` reaches whoever holds the product area now, so a sender never
 * copies a holder's name that a handover or a new holder has already changed.
 *
 * - **Day-one roles** are `product`, `devops-lead`, `ops` and `finance`; each names one area folder under the Areas root.
 * - **A role is read from `role:<name>`** (case, spacing and stray spaces do not matter). A bare role word is a role
 *   only when the caller asks for bare words, so an existing bot or joined name that is spelled the same still wins
 *   where the gateway checks it first (`apps/mcp/src/tools/notes/mail.js`).
 * - **The holder** of an area is the same rule as a bot's area mail (`holderOfArea`, which `botMail.js` `botOfArea`
 *   also uses): the owner when it is a bot, or a person's one delegate, never Tex. A person with no delegate holds for
 *   no bot, so nothing is sent to them by role.
 *
 * Pure and dependency-free, so the gateway, the workspace object and the app read the same rule.
 */

/** Each day-one role, and the area folder (under the Areas root) it holds. */
const DAY_ONE_ROLES = Object.freeze({
  product: "product",
  "devops-lead": "devops",
  ops: "operations",
  finance: "operations/Finance",
});

const ROLE_NAMES = Object.freeze(Object.keys(DAY_ONE_ROLES));

const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/**
 * The role a mail `to` names, or null. `role:product` is a role; a bare word (`product`) only with `{bare: true}`. An
 * unknown role (`role:nobody`) is no role at all, so it is refused as an unknown name rather than sent anywhere.
 * Why: a sender names the role, not the person who holds it today (`agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md``).
 */
function roleOf(raw, { bare = false } = {}) {
  const text = word(raw);
  if (text === null) return null;
  const prefixed = /^role\s*:\s*(.+)$/i.exec(text);
  const name = (prefixed !== null ? prefixed[1] : bare ? text : "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(DAY_ONE_ROLES, name) ? name : null;
}

/**
 * The area folder a role holds under the Areas root (`areas/product`), or null for a word that is no role. The root's
 * trailing slashes are stripped, so `areas/` and `areas` read the same. Why: a role's mail is kept in the area that holds
 * it, so a new holder reads the same folder (`agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md``).
 */
function roleArea(areasRoot, role) {
  if (!Object.prototype.hasOwnProperty.call(DAY_ONE_ROLES, role)) return null;
  const root = String(areasRoot ?? "").replace(/\/+$/, "");
  return `${root}/${DAY_ONE_ROLES[role]}`;
}

/**
 * The bot an area's `about.md` properties say holds it, or null: the owner when it is a bot; for a person owner
 * (`@handle`), that person's one delegate (`delegate:`, else the older `helper:`). Tex never holds an area by mail.
 * Mirrors the area branch of `botOfArea` in `apps/mcp/src/workspaceStore/botMail.js`, which calls this.
 *
 * With `seatOf` (`(@handle) => mail name | null`, given only where the delegate seat is on), a person owner's seat is
 * read first: one delegate per person, set on their person card (`projects/delegate-seat`, Seyi 2026-12-08).
 *
 * Why: a role must reach the same bot an area's own mail reaches; two copies of the rule would drift apart (`agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md``).
 */
function holderOfArea(properties, seatOf = null) {
  const owner = word(properties?.owner);
  if (owner === null) return null;
  // A person's one delegate seat (their person card's `delegate:`, `projects/delegate-seat`, SUPA-194) wins over the
  // area's own line, which is still read until it is migrated away.
  const seat = owner.startsWith("@") && typeof seatOf === "function" ? word(seatOf(owner)) : null;
  if (seat !== null && !seat.startsWith("@") && seat.toLowerCase() !== "tex") return seat;
  const bot = owner.startsWith("@") ? word(properties?.delegate) ?? word(properties?.helper) : owner;
  if (bot === null || bot.startsWith("@") || bot.toLowerCase() === "tex") return null;
  return bot;
}

/**
 * Whether a person's delegate seat is on (`CONTEXT_DELEGATE_SEAT`, `projects/delegate-seat`): "on" for everyone, or a
 * list of handles (`@seyi, @kim`) for those people only, so one person's areas can move to the seat before another's
 * yes is in. Anything else is off.
 */
function seatOn(setting, handle) {
  const said = typeof setting === "string" ? setting.trim().toLowerCase() : "";
  if (said === "on") return true;
  const who = typeof handle === "string" ? handle.trim().toLowerCase().replace(/^@*/, "@") : "";
  if (said === "" || who === "@") return false;
  return said.split(/[\s,]+/).filter(Boolean).map((each) => each.replace(/^@*/, "@")).includes(who);
}

module.exports = {
  seatOn,
  DAY_ONE_ROLES,
  ROLE_NAMES,
  roleOf,
  roleArea,
  holderOfArea,
};
