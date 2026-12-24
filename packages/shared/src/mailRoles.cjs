"use strict";

// Position IDs come from the workspace chart. Old area addresses can be
// declared on the Areas root as mail_aliases: [alias=folder/subfolder].
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function roleOf(raw, { bare = false } = {}) {
  if (typeof raw !== "string") return null;
  const text = raw.trim().toLowerCase();
  const name = /^role\s*:\s*(.+)$/.exec(text)?.[1] ?? (bare ? text : "");
  return slug.test(name) ? name : null;
}
function roleArea(root, role, aliases) {
  if (!Array.isArray(aliases) || !slug.test(role)) return null;
  const matches = aliases.filter(
    (a) => typeof a === "string" && a.startsWith(role + "="),
  );
  if (matches.length !== 1) return null;
  const path = matches[0].slice(role.length + 1);
  if (
    !path.split("/").every((part) => /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(part))
  )
    return null;
  return String(root).replace(/\/+$/, "") + "/" + path;
}
const word = (value) =>
  typeof value === "string" && value.trim() ? value.trim() : null;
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
  const seat =
    owner.startsWith("@") && typeof seatOf === "function"
      ? word(seatOf(owner))
      : null;
  // Tex in the seat is the person's own app: the area is theirs to answer, and no older line stands in for it.
  if (seat !== null && seat.toLowerCase() === "tex") return null;
  if (seat !== null && !seat.startsWith("@")) return seat;
  const bot = owner.startsWith("@")
    ? (word(properties?.delegate) ?? word(properties?.helper))
    : owner;
  if (bot === null || bot.startsWith("@") || bot.toLowerCase() === "tex")
    return null;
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
  const who =
    typeof handle === "string"
      ? handle.trim().toLowerCase().replace(/^@*/, "@")
      : "";
  if (said === "" || who === "@") return false;
  return said
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((each) => each.replace(/^@*/, "@"))
    .includes(who);
}

module.exports = {
  seatOn,
  roleOf,
  roleArea,
  holderOfArea,
};
