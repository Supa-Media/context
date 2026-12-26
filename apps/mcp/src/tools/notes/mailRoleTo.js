// Position mail keeps its address on the original note. Only a legacy area
// alias resolves to a name. New seats never need a change to this file.
import mailRoles from "../../../../../packages/shared/src/mailRoles.cjs";
import { factProps } from "../../tree/facts.js";
import { areasRootOf, onceFor } from "./botCards.js";
import { botCardOf } from "./botBind.js";
import { withTexSeats } from "../../workspaceStore/orgChart.js";
import { seatOfPerson, texSeated } from "./personSeat.js";
import { servedListingStore } from "../../tree/served.js";

const { holderOfArea, roleArea } = mailRoles;

/**
 * Who holds `role` now: `{role, area, holder, mail}`, or `{error}` with the fix to say. `mail` is the holder's card's
 * mail name, the one its line is stored under. Why: a line to a role lands with whoever holds it now (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
 *
 * @param {object} store
 * @param {string} role a position ID or a legacy area address
 */
/**
 * `store`, able to list the bots' folders, so a seat's bot card is found whoever's folder it is in. A tool call's store
 * has no `treeEntries` of its own, and without one `botCards` looks only in the sender's own bots folder: every
 * `role:pos-N` held by another person's bot was refused as "card" (Dev2's `role:pos-12` to Billy in `bots/shyoh/`,
 * 2026-12-16, logged `role_mail_refused` reason card). The folders cards live in are listed, not the whole tree, and
 * once for each store this returns: every send in the app listed every note there is (SUPA-292, 2026-12-23).
 */
export function listed(store) {
  if (typeof store?.treeEntries === "function" || typeof store?.treeManifest !== "function") return store;
  const listing = servedListingStore(store, { narrow: true });
  return Object.assign(Object.create(store), { treeEntries: () => listing.treeEntries(), treeEntriesUnder: (folders) => listing.treeEntriesUnder(folders), cardLevels: true });
}

/** Said when the org chart could not be read: nothing was sent, and the same line may be sent again. */
const CHART_BUSY = "conflict: the org chart can't be read right now, so nothing was sent. Try again in a few seconds.";

/** Why a position address was refused, logged by reason (never a note's words), so a refusal can be traced. */
function refuse(reason, role, error = null) {
  try {
    console.warn(JSON.stringify({ event: "role_mail_refused", reason, role, ...(error ? { error: String(error?.message ?? error).slice(0, 120) } : {}) }));
  } catch {
    // Logging never breaks the answer.
  }
  // A chart that could not be read says nothing about the seat, so it is never told as a wrong address (2026-12-24).
  if (reason === "chart-unreadable") return { error: CHART_BUSY };
  return { error: "refused: no verified destination for this position. Check the org chart and bot card." };
}

/**
 * The address of the numbered position `role`, from one question to the workspace object, which reads the chart from
 * the position notes it holds (`workspaceStore/orgChart.js`) and names the seat only to a reader who may open its note:
 * what the gateway's own chart checks, which opens every position's and every area's note, one call each, and held each
 * message in the app for about twelve seconds (SUPA-292, 2026-12-23). Null for anything but a clear answer, and the
 * whole chart is read as before to say why.
 */
export async function seatHere(store, role) {
  if (typeof store.objectBots?.position !== "function") return null;
  const answer = await onceFor(store, `seat ${role}`, () => store.objectBots.position("seat", { as: role })).catch(() => null);
  const seat = answer?.ok === true && Number.isSafeInteger(answer.version) && answer.version >= 1 ? answer.seat : null;
  if (seat?.id !== role) return null;
  const address = "role:" + seat.id;
  if (!seat.actor || seat.kind === "human") return { role: seat.id, position: true, mail: address, holder: seat.actor ? "human holder" : "vacant" };
  const card = await botCardOf(listed(store), seat.actor, { byMail: true });
  if (!card || card.ambiguous || card.taken || card.mail !== seat.actor) return null;
  return { role: seat.id, position: true, holder: seat.actor, mail: address };
}

export async function resolveRole(store, role, { explicit = true } = {}) {
  // Read under the sender's grant on every send. Never infer a position holder from
  // an area owner, an old thread, or an unpublished position edit.
  const positionId = /^pos-[1-9][0-9]{0,8}$/.test(role);
  const seated = explicit && positionId && store.mailPositionChart ? await seatHere(store, role) : null;
  if (seated !== null) return seated;
  if (explicit && store.mailPositionChart) {
    try {
      let view = await store.mailPositionChart(role);
      // A read that came back with no chart at all is retried once: a position ID can only be a chart's (SUPA-234).
      if (positionId && !view?.chart) view = await store.mailPositionChart(role);
      // `role:cto` and `role:pos-17` name one seat; the address kept is the permanent ID.
      const byId = view.chart?.positions.filter((p) => p.id === role) ?? [];
      const seats = byId.length ? byId : (view.chart?.positions.filter((p) => p.aliases?.includes(role)) ?? []);
      if (seats.length) {
        // The seat itself must be as the owner published it (`publishedSeat`: id, kind, holder and note, read live);
        // the rest of the chart need not be. A reader who can't see one private area's note, or an area reassigned
        // since the last publish, made the whole chart stale for them, and every `role:pos-N` was refused (Dev2's
        // `role:pos-12`, 2026-12-16), though the seat the line goes to was exactly as published.
        if (!Number.isSafeInteger(view.version) || view.version < 1 || view.issues?.length)
          return refuse("unpublished", role);
        // A position Tex holds is its person's to answer, so mail to it goes where theirs does (`withTexSeats`).
        const seat = withTexSeats(view.chart.positions).find((p) => p.id === seats[0].id);
        if (seats.length !== 1 || view.deliverySeat?.id !== seat.id)
          return refuse(view.authorityStale ? "seat-changed" : "seat-unpublished", role);
        const address = "role:" + seat.id;
        if (!seat.actor || seat.kind === "human")
          return {
            role: seat.id,
            position: true,
            mail: address,
            holder: seat.actor ? "human holder" : "vacant",
          };
        const card = await botCardOf(listed(store), seat.actor, { byMail: true });
        if (!card || card.ambiguous || card.taken || card.mail !== seat.actor)
          return refuse("card", role);
        return { role: seat.id, position: true, holder: seat.actor, mail: address };
      }
      if (view.authorityStale || view.issues?.length) return refuse("stale", role);
      // No seat in the chart for a permanent ID, or the live notes name one the chart lacks: the legacy area aliases
      // cannot know either, so falling through told Linus "pos-3 is no role here" (2026-12-22). Refuse for the real reason.
      if (positionId || view.deliverySeat) return refuse(view.chart ? "seat-unpublished" : "chart-empty", role);
    } catch (error) {
      return refuse("chart-unreadable", role, error);
    }
  }
  // No chart reader on this store (a store the authority preview did not reach): a permanent position ID is still the
  // workspace object's chart's, read through `objectBots.position("reach")` as the mail-reach check reads it. Falling
  // through to the legacy area aliases told a bot "pos-1 is no role here" on a direct-mail note (Grok Bot, 2026-12-23).
  if (explicit && positionId && !store.mailPositionChart && typeof store.objectBots?.position === "function") {
    const reach = await store.objectBots.position("reach", {}).catch(() => null);
    const seats = reach?.ok && Array.isArray(reach.seats) ? reach.seats : null;
    const seat = seats?.find((p) => p.id === role) ?? null;
    if (seat === null) return refuse(seats ? "seat-unpublished" : "chart-empty", role);
    const address = "role:" + seat.id;
    if (!seat.actor || seat.kind === "human") return { role: seat.id, position: true, mail: address, holder: seat.actor ? "human holder" : "vacant" };
    const card = await botCardOf(listed(store), seat.actor, { byMail: true });
    if (!card || card.ambiguous || card.taken || card.mail !== seat.actor) return refuse("card", role);
    return { role: seat.id, position: true, holder: seat.actor, mail: address };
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
  const byTex = typeof properties.owner === "string" && properties.owner.trim().startsWith("@") && (await texSeated(store, properties.owner.trim()));
  const holder = byTex ? null : holderOfArea(properties);
  if (holder === null) {
    const owner =
      typeof properties.owner === "string" ? properties.owner.trim() : "";
    return {
      error: owner.startsWith("@")
        ? `refused: role ${role} is held by ${owner}, who has no executive assistant or other bot acting for them; name them with to`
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
