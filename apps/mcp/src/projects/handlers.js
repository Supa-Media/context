import { toolProjectIds } from "./actions/number.js";
import { toolOpenProject } from "./actions/create.js";

export const projectHandlers = {
  create: ({ store, scope, rules, overrides, args, options }) =>
    toolOpenProject(store, scope, rules, overrides, args, options.noteWrite),
  number: ({ store, scope, rules, overrides, args }) =>
    toolProjectIds(store, scope, args, rules, overrides),
};
