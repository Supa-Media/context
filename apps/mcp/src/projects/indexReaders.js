import { handleProjectList } from "../live/projectListRoute.js";

// Both transports use the same permissions, index, rollout switch and budgets.
export const projectIndexReaders = new Map([
  ["workspace", (request, store, session, env, envelope) =>
    handleProjectList(request, store, session, Date.now(), env?.CONTEXT_PROJECT_INDEX, envelope)],
]);
