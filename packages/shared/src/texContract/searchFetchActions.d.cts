/** Types for `searchFetchActions.cjs`; see that file for the rules and the reasons. */
export interface ActionRow {
  name: string;
  action: string;
  call: { query?: string; id?: string; args?: Record<string, unknown> };
  args: string[];
  hot?: boolean;
  line: string;
}
export declare const SEARCH_ACTIONS: ActionRow[];
export declare const FETCH_ACTIONS: ActionRow[];
export declare const ROUTED_ACTIONS: { search: Set<string>; fetch: Set<string> };
export declare function searchFetchRows(tool: string): ActionRow[] | null;
export declare function rowLine(row: ActionRow): string;
export declare function rowManual(found: { tool: string; row: ActionRow }): string;
export declare function findSearchFetchAction(name: string): { tool: "search" | "fetch"; row: ActionRow } | null;
