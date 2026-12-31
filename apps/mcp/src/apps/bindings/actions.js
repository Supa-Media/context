import { projectHandlers } from "../../projects/handlers.js";
import { unreached } from "../../../../../packages/projects/unreached.js";

export const actionBindings = {
  projects: {
    ...projectHandlers,
    // The object lists only sheets this session may open, as it does for orient's health answer.
    unreached: ({ store, args }) => unreached(args, async () => (await store.objectBots?.lifecycleUnknown?.()) ?? null),
  },
};
