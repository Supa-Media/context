/**
 * The published org chart as the workspace object holds it now (`authorityChart.js` `publishChart`): its seats
 * (`mailSeats`: id, kind, actor, path, parent, areas, since, aliases, title), its links, its version and when it was
 * published. Read fresh on every call, so a change to the chart holds from the next call on
 * (`docs/decisions/identity-and-access/former-position-holders.md`).
 */
import { objectReader } from "../store/objectLookup.js";

/** `{seats, links, version, publishedAt}`; `seats` is null when no chart is published or it cannot be read. */
export async function readPublishedChart(store) {
  const none = { seats: null, links: [], version: null, publishedAt: null };
  try {
    const client = objectReader(store?.objectReading ?? {})?.client;
    if (typeof client?.readDecision !== "function") return none;
    const answer = await client.readDecision({ decisionId: "chart" });
    const decision = answer?.ok ? answer.decision : null;
    const record = decision?.record;
    if (!Array.isArray(record?.mailSeats)) return none;
    const at = Number(record.publishedBy?.at);
    return {
      seats: record.mailSeats,
      links: Array.isArray(record.links) ? record.links : [],
      version: Number.isFinite(Number(decision.version)) ? Number(decision.version) : null,
      publishedAt: Number.isFinite(at) ? at : null,
    };
  } catch {
    return none;
  }
}
