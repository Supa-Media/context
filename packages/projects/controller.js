import { diagnoseProject } from "./diagnoseProject.js";
import { loadProjectDirectory } from "./projectDirectory.js";

export const groupFor = state => state === "complete" ? 3 : state === "monitoring" ? 2 : ["ready", "review", "close"].includes(state) ? 1 : 0;

export async function readController(source, options, budget) {
  // Keep diagnosis in the same web chunk as the other Projects views.
  const directory = await loadProjectDirectory();
  return directory.readController(source, options, budget, { groupFor, diagnoseProject });
}
