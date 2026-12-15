/**
 * Mail to a role (agent mail v2, change 8; Seyi approved 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`): a
 * line to `role:product` is sent to whoever holds the product area now (`packages/shared/src/mailRoles.cjs`), so a
 * sender never names a holder that a handover or a new holder has since changed.
 *
 * The holder is read from the area's `about.md` on every send, never remembered, and resolves to its bot's mail name
 * on its card (`botBind.js` `botCardOf`), so the line lands where an area's own mail lands. Nothing crosses owners:
 * the holder is the area's own, and a person-held area with no delegate bot is refused, never sent to someone else.
 * Why: the holder changes without the sender's knowing, so it is read at send time (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
 */

import mailRoles from "../../../../../packages/shared/src/mailRoles.cjs";
import { factProps } from "../../tree/facts.js";
import { areasRootOf } from "./botCards.js";
import { botCardOf } from "./botBind.js";
import { seatOfPerson } from "./personSeat.js";

const { holderOfArea, roleArea } = mailRoles;

/**
 * Who holds `role` now: `{role, area, holder, mail}`, or `{error}` with the fix to say. `mail` is the holder's card's
 * mail name, the one its line is stored under. Why: a line to a role lands with whoever holds it now (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
 *
 * @param {object} store
 * @param {string} role an area role or the published CTO position
 */
export async function resolveRole(store, role) {
  // Read under the sender's grant on every send. Never infer the CTO from
  // an area owner, an old thread, or an unpublished position edit.
  if (role === "cto") {
    const unavailable = { error: "refused: no verified current CTO bot. Check the published chart and bot card." };
    try {
      const view = await store.mailPositionChart?.();
      if (view?.authorityStale !== false || !Number.isSafeInteger(view.version) || view.version < 1 || view.issues?.length) return unavailable;
      const seats = view.chart.positions.filter(p => p.id === role);
      const [seat] = seats;
      if (seats.length !== 1 || seat.kind !== "bot" || !seat.actor) return unavailable;
      const card = await botCardOf(store, seat.actor, { byMail: true });
      if (!card || card.ambiguous || card.taken || card.mail !== seat.actor) return unavailable;
      return { role, holder: seat.actor, mail: card.mail };
    } catch {
      return unavailable;
    }
  }
  const area = roleArea(await areasRootOf(store), role);
  if (area === null) return { error: `refused: "${role}" is no role here` };
  const about = `${area}/about.md`;
  const properties = (await factProps(store, [about]))?.get(about)?.props?.properties ?? null;
  if (properties === null) return { error: `refused: role ${role} has no area here: its area ${area} has no about.md, so no one holds it` };
  // A person owner's one delegate seat comes first, as for the area's own mail (`personSeat.js`, SUPA-194).
  const owned = typeof properties.owner === "string" && properties.owner.trim().startsWith("@") ? await seatOfPerson(store, properties.owner.trim()) : null;
  if (owned !== null) return { role, area, holder: owned.name, mail: owned.mail };
  const holder = holderOfArea(properties);
  if (holder === null) {
    const owner = typeof properties.owner === "string" ? properties.owner.trim() : "";
    return {
      error: owner.startsWith("@")
        ? `refused: role ${role} is held by ${owner}, who has no delegate bot; name them with to`
        : `refused: role ${role} is held by no bot here; name the one you mean with to`,
    };
  }
  const found = await botCardOf(store, holder);
  if (found === null) return { error: `refused: role ${role} is held by ${holder}, which has no bot card here; name them with to` };
  if (found.ambiguous) return { error: `refused: role ${role} is held by ${holder}, and ${found.ambiguous.join(" and ")} both answer to that name; name the one you mean with to` };
  return { role, area, holder, mail: found.mail };
}
