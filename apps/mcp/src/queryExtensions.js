// The app label is a cost-reporting hint, never a grant or a switch. Only a
// validated wire option selects an enrichment. Both gateway and object apply
// the same adapter, with independent visibility checks in their own scopes.
import { queryBindings } from "./apps/bindings/query.js";

export function queryExtension(options) {
  return (options.diagnose && queryBindings.projects) || null;
}

// Normalize stored properties consistently for filtering, sorting and display.
export { meetingProperties as queryProperties } from "./meetings/queryProperties.js";
