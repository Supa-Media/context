// Read a local scenario from stdin. No network, workspace writes or dispatch.
import { readFileSync } from "node:fs";
import { decisionRoute } from "../apps/mcp/src/approvals/decisionRoute.js";
import { replayStep } from "../apps/mcp/src/approvals/dependencyReplay.js";
import { rehearsal } from "../apps/mcp/src/projects/rules.js";
import { routingMetrics } from "../apps/mcp/src/approvals/routingMetrics.js";

const scenario = JSON.parse(readFileSync(0, "utf8"));
const { steps, decision } = rehearsal({ decisionRoute, replayStep }).rehearseScenario(scenario);
const metrics = scenario.history ? routingMetrics(scenario.history, scenario.now) : null;
console.log(JSON.stringify({ steps, metrics, decision }, null, 2));
