// Tests of the workspace object's chart readers seed the seats the position notes would describe
// (`src/workspaceStore/orgChart.js`) and the decision grants the chart row keeps, without writing notes.
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { registerOrgSource } from "../src/workspaceStore/orgChart.js";

/** The chart row with `links` (and any other grants), and `mailSeats` as the notes' seats. */
export function seedChart(sql, { mailSeats = [], ...grants }) {
  registerOrgSource(sql, { seats: () => mailSeats });
  return workspaceDecisionLedger(sql).create("chart", grants);
}

/** A changed chart: new seats as the notes now describe them, and the grants replaced at `version`. */
export function replaceChart(sql, version, { mailSeats = [], ...grants }) {
  registerOrgSource(sql, { seats: () => mailSeats });
  return workspaceDecisionLedger(sql).replace("chart", version, grants);
}

/** Seats alone, as position notes would describe them, with no grants row. */
export function seedSeats(sql, mailSeats) {
  registerOrgSource(sql, { seats: () => mailSeats });
}
