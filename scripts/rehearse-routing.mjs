// Read a local scenario from stdin. No network, workspace writes or dispatch.
import { readFileSync } from "node:fs";
import { rehearse } from "../apps/mcp/src/projects/routingReplay.js";
import { routingMetrics } from "../apps/mcp/src/projects/routingMetrics.js";
import { rehearseDecision } from "../apps/mcp/src/projects/decisionRoute.js";

const scenario = JSON.parse(readFileSync(0, "utf8"));
const decision = scenario.request ? rehearseDecision({ ...scenario.request, csv: scenario.csv, workspace: scenario.workspace, project: scenario.project, revision: scenario.revision, now: scenario.now }) : undefined;
const steps = rehearse({ ...scenario, csv: decision?.csv ?? scenario.csv });
const metrics = scenario.history ? routingMetrics(scenario.history, scenario.now) : null;
console.log(JSON.stringify({ steps, metrics, decision }, null, 2));
