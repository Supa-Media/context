import { indexCatalog } from "../apps/indexCatalog.js";
import { offerQuestion } from "../apps/offerQuestion.js";
import { pluginEnabled, readEnablement } from "../plugins/enablement.js";
import { contextPluginById } from "../plugins/catalog.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { appOf } from "../../../../packages/sdk/offers.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { objectReader } from "../store/objectLookup.js";

const unavailable = { error: "note_query_unavailable" };

/**
 * The rows of an app's offered index (`meetings.notes`) for one value, for another app's page. The index is the app's, so
 * nothing answers while the app is off. The object finds the notes and judges each before it counts. The gateway judges
 * every one it looked at again, and answers nothing where the two disagree.
 */
export async function runOfferQuery(store, session, offer, input, catalog = indexCatalog, plugin = contextPluginById) {
  const offered = typeof offer === "string" ? catalog.offered(offer) : undefined;
  if (!offered) return { error: "unknown_offer" };
  if (!offerQuestion(offered, input)) return { error: "invalid_query" };
  try {
    const settings = await readEnablement(store);
    if (settings.error) return unavailable;
    if (!pluginEnabled(plugin("context-app-" + appOf(offer)), settings.decisions)) return { error: "app_disabled" };
    const reader = objectReader(store?.objectReading ?? {});
    if (!reader || reader.judged.scope !== session.scope) return unavailable;
    const { client, judged, settledBehind } = reader;
    const access = await loadPrivacyState(store);
    if (access.error) return unavailable;
    const found = await client.facts({ ask: "queryNotes", offer, query: input, ...judged, surface: "app" });
    if (!found?.served || settledBehind(found)) return unavailable;
    if (found.error) return { error: found.error };
    if (!Array.isArray(found.matched) || !Array.isArray(found.page?.rows)) return unavailable;
    const sees = (path) => typeof path === "string" && isNotePath(path) && !isPlumbing(path) &&
      canSee(path, session.scope, access.rules, access.overrides, session.grantedGroups);
    const looked = new Set(found.matched);
    if (![...looked].every(sees) || !found.page.rows.every((row) => row.noteId && looked.has(row.path))) return unavailable;
    return found.page;
  } catch {
    return unavailable;
  }
}
