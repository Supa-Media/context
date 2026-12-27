/**
 * `vault_type` `do: "saved_card_sites"`: THE HOSTS A PERSON'S SAVED CARDS CAN FILL, AND NOTHING ELSE.
 *
 * Tex's job gate (tex#1406, `vaultBrowser.js` `savedCardSitesOn`) lets a job name a web address only when that address
 * is one of these hosts. The answer is `{"sites": [hosts]}`: hosts only, lower-cased, never a card's name, number or
 * any other field. Only the person's own one-to-one chat gets a list. A group grant gets an empty one, and so does a
 * card with no site list, which adds nothing.
 *
 * Which vaults are read is the same as `fill_card`'s (`vault/reach.js`): the turn's own vault, then every other
 * workspace the turn reaches, and an entry counts only when `actorMayUse` lets this actor use it. Reads names and sites
 * only; no secret is opened.
 *
 * Known limit, accepted for this stop-gap: a card that pays on any site, and a card a shop keeps itself, list nothing.
 * tex#1400 is the real fix.
 */

import { entryType } from "../../../../packages/shared/src/vaultShapes.cjs";
import { actorMayUse, listMeta, siteHost } from "./entries.js";
import { openVault, otherVaultNames } from "./reach.js";

/** A list this long is more than any person's cards can fill; the rest is dropped, never an error. */
export const MAX_CARD_SITES = 200;

async function hostsIn(vault, into) {
  const keys = vault?.encryptionKey;
  const workspaceId = vault?.actor?.workspaceId;
  if (!keys || typeof workspaceId !== "string") return;
  const entries = await listMeta(vault, keys, workspaceId).catch(() => []);
  for (const { meta } of entries) {
    if (entryType(meta) !== "card" || !actorMayUse(meta, vault.actor)) continue;
    for (const site of Array.isArray(meta.sites) ? meta.sites : []) {
      const host = siteHost(site);
      // Bare, as `siteMatches` compares them: "www.shop.example" fills what "shop.example" names.
      if (host !== null) into.add(host.startsWith("www.") ? host.slice(4) : host);
    }
  }
}

/**
 * The sorted hosts the person's cards can fill, from the turn's own vault and every other vault it reaches. `store` is
 * the turn's store, whose `actor` names the person the grant belongs to.
 */
export async function savedCardSites(store) {
  const hosts = new Set();
  await hostsIn(store, hosts);
  for (const name of otherVaultNames(store)) {
    const vault = await openVault(store, name);
    if (vault !== null) await hostsIn(vault, hosts);
  }
  return [...hosts].sort().slice(0, MAX_CARD_SITES);
}
