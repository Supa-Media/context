import { isServerRefusal } from "../../browser/errors";

// A missing connection can leave the last view on screen. An explicit
// refusal or work limit stops the operation, including any per-sheet reads.
export function stopsProjectRead(error: unknown): boolean {
  return isServerRefusal(error) || (error instanceof Error &&
    ["folder_query_refused", "query_budget_exceeded", "index_unavailable", "project_index_unavailable"].includes(error.message));
}
