// Read a local scenario from stdin. No network, workspace writes or dispatch.
import { readFileSync } from "node:fs";
import { rehearse } from "../apps/mcp/src/projects/routingReplay.js";
import { routingMetrics } from "../apps/mcp/src/projects/routingMetrics.js";

const scenario = JSON.parse(readFileSync(0, "utf8"));
const steps = rehearse(scenario);
const metrics = scenario.history ? routingMetrics(scenario.history, scenario.now) : null;
console.log(JSON.stringify({ steps, metrics }, null, 2));
