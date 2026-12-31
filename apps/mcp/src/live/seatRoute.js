/**
 * `POST /files/seat`: the bots page's delegate bar (SUPA-194, placement A). The reader's own delegate seat and
 * missed-asks bot, read from and written to their person card through `personSeat.js`, the same code `manage area
 * { seat, dead_letter }` runs, so the app and an agent are held by one guard and one flag.
 *
 * `{}` answers `{ kind: "seat", on, seat, dead_letter, bots }`: whether `CONTEXT_DELEGATE_SEAT` is on for the reader,
 * the two names their card holds now ("" for none), and their own bots, the only ones a seat may name beside Tex, which
 * the menu adds itself (their seat only, never missed asks). `{ seat }`,
 * `{ dead_letter }` or both (a bot's name, or null to take it away) set them, then answer the same shape. While the
 * seat is off for the reader the answer is `on: false` and nothing else, and a set is refused; the bar is not drawn.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { loadPrivacyState } from "../privacy/state.js";
import { factProps } from "../tree/facts.js";
import { areasRootOf, botCards, speakerOf } from "../tools/notes/botCards.js";
import { personCardPath, seatsOn, texSeated, toolSetSeat } from "../tools/notes/personSeat.js";
import { change } from "../tools/notes/noteChange.js";
import { listed } from "../tools/notes/mailRoleTo.js";

const { cardMailName, cardName, cardOwner } = botFolders;

export const SEAT_PATH = "/files/seat";

const MAX_BODY_BYTES = 1024;
const MAX_NAME = 120;
/** The most of the reader's own bots the menu lists. */
export const MAX_SEAT_BOTS = 50;

/** `{}` to read, `{ seat?, dead_letter? }` to set, or null for anything else: unknown keys are refused. */
export async function seatAskOf(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return {};
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    const ask = {};
    for (const [key, value] of Object.entries(body)) {
      if (key !== "seat" && key !== "dead_letter") return null;
      if (value !== null && (typeof value !== "string" || value.length > MAX_NAME || /[\n\r\0]/.test(value))) return null;
      ask[key] = value;
    }
    return ask;
  } catch {
    return null;
  }
}

const text = (value) => (typeof value === "string" ? value.trim() : "");

/**
 * The reader's seat as the bar shows it, or `{ on: false }` while the seat is off for them. Tex in the position under
 * theirs is their delegate whatever bot the card names, so the bar says Tex.
 */
export async function seatState(store) {
  const me = speakerOf(store).toLowerCase();
  if (me === "" || !seatsOn(store, me)) return { kind: "seat", on: false };
  const root = await areasRootOf(store);
  const path = personCardPath(root, me);
  const properties = path === null ? null : ((await factProps(store, [path]))?.get(path)?.props?.properties ?? null);
  const person = properties !== null && properties.kind === "person";
  const cards = await botCards(listed(store), { root, owners: [me] });
  const bots = cards
    .filter((card) => cardOwner(card).toLowerCase() === me)
    .map((card) => ({ name: cardName(card), mail: cardMailName(card) }))
    .filter((bot) => bot.name !== "" && bot.mail !== "tex")
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_SEAT_BOTS);
  const tex = await texSeated(store, me, properties);
  return { kind: "seat", on: true, me, seat: tex ? "Tex" : person ? text(properties.delegate) : "", dead_letter: person ? text(properties.dead_letter) : "", bots };
}

/** Serves the bar for `session` on `store`; `store.actor` is the session's person (`http/route.js`). */
export async function handleSeat(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const ask = await seatAskOf(request);
  if (ask === null) return json({ error: "invalid_request" }, 400);
  if (Object.keys(ask).length > 0) {
    if (!hasScope(session, SCOPE_WRITE)) return json({ error: "forbidden" }, 403);
    const privacy = await loadPrivacyState(store);
    if (privacy.error) return json({ error: "unavailable" }, 503);
    const result = await toolSetSeat(store, session.scope, privacy.rules, privacy.overrides, ask, change);
    // The tool's own words, which name the fix: a bot not the reader's, or the seat off for them.
    if (result.isError) return json({ error: "refused", message: result.content?.[0]?.text ?? "refused" }, 409);
  }
  const state = await seatState(store).catch(() => null);
  if (state === null) return json({ error: "unavailable" }, 503);
  console.log(JSON.stringify({ event: "seat_bar", set: Object.keys(ask).length > 0, on: state.on }));
  return json(state);
}
