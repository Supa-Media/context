/** Types for `lineRoutes.cjs`; see that file for the reasons. The answers are Tex's Worker's. */

export declare const LINE_ROUTES_PATH: "/tex/line-routes";
export declare const LINE_ROUTE_OPS: readonly ["list", "switch"];
export declare const LINE_ROUTE_TARGETS: readonly ["staging", "production"];

export type LineRouteTarget = (typeof LINE_ROUTE_TARGETS)[number];
export type LineRouteRequest = { op: "list" } | { op: "switch"; to: LineRouteTarget; phone: string } | { op: "switch"; to: LineRouteTarget; groupKey: string };
export declare function lineRouteRequest(body: unknown): LineRouteRequest | null;

/** One chat on staging: a 1:1 by its person's phone, a group by its key. */
export type LineRoute = { kind: "dm" | "group"; phone?: string; groupKey?: string; to: LineRouteTarget; by: string | null; at: number };

/** `op: "list"`. */
export type LineRouteList = { ok: true; routes: LineRoute[] } | { ok: false; error: string };
/** `op: "switch"`: where the chat was, where it is, and whether it was told in one line. */
export type LineRouteSwitch = { ok: true; to: LineRouteTarget; was: LineRouteTarget; told: boolean; stagingCommit?: string | null } | { ok: false; error: string };

export declare const LINE_SELF_OPS: readonly ["get", "switch"];
export type LineSelfRequest = { op: "get" } | { op: "switch"; to: LineRouteTarget };
export declare function lineSelfRequest(body: unknown): LineSelfRequest | null;
/** `lineSelf`: where the caller's own 1:1 is answered, and for a switch where it was and whether it was told. */
export type LineSelfAnswer = { ok: true; to: LineRouteTarget; was?: LineRouteTarget; told?: boolean } | { ok: false; error: string };
