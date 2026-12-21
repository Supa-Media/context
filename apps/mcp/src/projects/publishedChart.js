/**
 * The org chart as the workspace object reads it now: its seats, read from the position notes on every call
 * (`workspaceStore/orgChart.js`; id, kind, actor, path, parent, areas, since, aliases, title), and the decision grants
 * an owner published (`authorityChart.js` `publishChart`): links, their version and when they were published. A saved
 * position note holds from the next call on (`docs/decisions/identity-and-access/former-position-holders.md`).
 */
import { objectReader } from "../store/objectLookup.js";

/** `{seats, links, version, publishedAt}`; `seats` is null when the workspace has no positions or it cannot be read. */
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
