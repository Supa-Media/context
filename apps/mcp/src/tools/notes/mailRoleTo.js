// Position mail keeps its address on the original note. Only a legacy area
// alias resolves to a name. New seats never need a change to this file.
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
 * @param {string} role a position ID or a legacy area address
 */
export async function resolveRole(store, role, { explicit = true } = {}) {
  // Read under the sender's grant on every send. Never infer a position holder from
  // an area owner, an old thread, or an unpublished position edit.
  if (explicit && store.mailPositionChart) {
    const unavailable = {
      error:
        "refused: no verified destination for this position. Check the published chart and bot card.",
    };
    try {
      const view = await store.mailPositionChart(role);
      // `role:cto` and `role:pos-17` name one seat; the address kept is the permanent ID.
      const byId = view.chart?.positions.filter((p) => p.id === role) ?? [];
      const seats = byId.length ? byId : (view.chart?.positions.filter((p) => p.aliases?.includes(role)) ?? []);
      if (seats.length) {
        if (
          view.authorityStale !== false ||
          !Number.isSafeInteger(view.version) ||
          view.version < 1 ||
          view.issues?.length
        )
          return unavailable;
        const [seat] = seats;
        if (seats.length !== 1 || view.deliverySeat?.id !== seat.id)
          return unavailable;
        const address = "role:" + seat.id;
        if (!seat.actor || seat.kind === "human")
          return {
            role: seat.id,
            position: true,
            mail: address,
            holder: seat.actor ? "human holder" : "vacant",
          };
        const card = await botCardOf(store, seat.actor, { byMail: true });
        if (!card || card.ambiguous || card.taken || card.mail !== seat.actor)
          return unavailable;
        return { role: seat.id, position: true, holder: seat.actor, mail: address };
      }
      if (view.authorityStale || view.issues?.length) return unavailable;
    } catch {
      return unavailable;
    }
  }
  // Older workspaces can still address an area without a chart position.
  const root = await areasRootOf(store);
  const index = root + "/about.md";
  const aliases = (await factProps(store, [index]))?.get(index)?.props
    ?.properties?.mail_aliases;
  const area = roleArea(root, role, aliases);
  if (area === null && !explicit) return null;
  if (area === null) return { error: `refused: "${role}" is no role here` };
  const about = `${area}/about.md`;
  const properties =
    (await factProps(store, [about]))?.get(about)?.props?.properties ?? null;
  if (properties === null)
    return {
      error: `refused: role ${role} has no area here: its area ${area} has no about.md, so no one holds it`,
    };
  // A person owner's one delegate seat comes first, as for the area's own mail (`personSeat.js`, SUPA-194).
  const owned =
    typeof properties.owner === "string" &&
    properties.owner.trim().startsWith("@")
      ? await seatOfPerson(store, properties.owner.trim())
      : null;
  if (owned !== null)
    return { role, area, holder: owned.name, mail: owned.mail };
  const holder = holderOfArea(properties);
  if (holder === null) {
    const owner =
      typeof properties.owner === "string" ? properties.owner.trim() : "";
    return {
      error: owner.startsWith("@")
        ? `refused: role ${role} is held by ${owner}, who has no delegate bot; name them with to`
        : `refused: role ${role} is held by no bot here; name the one you mean with to`,
    };
  }
  const found = await botCardOf(store, holder);
  if (found === null)
    return {
      error: `refused: role ${role} is held by ${holder}, which has no bot card here; name them with to`,
    };
  if (found.ambiguous)
    return {
      error: `refused: role ${role} is held by ${holder}, and ${found.ambiguous.join(" and ")} both answer to that name; name the one you mean with to`,
    };
  return { role, area, holder, mail: found.mail };
}

// Never let an alias take an ordinary name away from a member or bot.
export async function roleRecipient(store, raw, to, names, folder) {
  const explicit = mailRoles.roleOf(raw);
  if (!explicit && typeof raw === "string" && /^\s*role\s*:/i.test(raw))
    return { error: "Invalid position ID." };
  if (
    !explicit &&
    (!to ||
      names.includes(to) ||
      (await botCardOf(store, to, { byMail: true })))
  )
    return null;
  const id = explicit ?? mailRoles.roleOf(raw, { bare: true });
  if (!id) return null;
  const result = await resolveRole(store, id, { explicit: !!explicit });
  if (result?.position && !folder)
    return { error: "Use a mail folder note for position mail." };
  return result;
}

export async function followUpRole(store, events, from, root) {
  const first = events.find((e) => e.kind === "mail" && e.at === root);
  if (first?.from !== from || !first.to?.startsWith("role:")) return null;
  const current = await resolveRole(store, first.to.slice(5));
  return current?.position
    ? current
    : { error: "Check the current position before sending a follow-up." };
}
