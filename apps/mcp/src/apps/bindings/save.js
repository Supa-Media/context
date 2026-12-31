// Only gateway code can register executable bindings. Keep the writer's
// dependency graph free of tool dispatch (which itself imports the writer).
import * as projects from "../../projects/saveHooks.js";
export const saveBindings = { projects };
