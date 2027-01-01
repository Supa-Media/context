// Apart from `orgChart.js`, which the apps' own asks read: `facts.js` loads those asks as it loads.
import { chartApp } from "../apps/chart.js";
import { workspaceFacts } from "./facts.js";
import { orgAreasAsk, registerOrgSource } from "./orgChart.js";

/** The object's `workspaceFacts`, registered as its org chart's source (`workspaceStore.js` builds its store with it). */
export function orgChartFacts(sql, objects, orgCore, actorLinks, moveLog) {
  const facts = workspaceFacts(sql, objects, { followsMoves: moveLog === "on" });
  const chart = chartApp();
  chart?.prepareLinks(sql, actorLinks === "on");
  registerOrgSource(sql, { facts, orgCore, actorLinks });
  chart?.prepare(sql);
  // An ask like the notes' own (`serve.js` `answerFacts`), answered from the chart's tables.
  return Object.assign(facts, { orgAreas: (_fields, sees) => orgAreasAsk(sql, sees) });
}
