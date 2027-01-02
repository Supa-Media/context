/**
 * Stands before `functions/lib/workspaceObjects/door.ts` in the tests (`vitest.config.ts`, `object-stand-in`).
 *
 * With no gateway named there is no object to reach. A token is only ever handed out once its person's object has it, so
 * for the calls that give it one (`lib/accessHandOff/`) an object that keeps whatever it is given stands there instead.
 * `vi.stubEnv("NO_OBJECTS", "1")` takes it away, for a test of what happens when nothing answers.
 */
import type * as Real from "../../functions/lib/workspaceObjects/door";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/workspaceObjects/door.ts?real";

import { looksStandIn } from "./looksObject.helpers";
import { shareLinksStandIn } from "./shareLinks.helpers";

const real = past as typeof Real;
const MINTS = new Set(["objectMint", "textsMint", "boundMint"]);

const keepsAll = {
  access: {
    connections: { put: async () => ({}) },
    texting: { openFor: async () => ({ status: "linked" }) },
    bound: { keep: async () => ({ kept: true }) },
  },
};

const ASKS = new Set(["groups", "seatNoteShares"]);
type RowsSay = { groups: { id: string; rows: number }[]; emails: string[]; outside: boolean; ids: string[] };
const held = globalThis as { __rowsSay?: RowsSay };
/** What an object's rows are said to name, where none stands: a test sets it, and puts it back. One for every copy of this module a worker loads. */
export const rowsSay: RowsSay = (held.__rowsSay ??= { groups: [], emails: [], outside: false, ids: [] });
const LINKS = new Set(["collect", "websiteLinks", "websiteAddress", "pageCover", "linkCover"]);

export const gatewayReachable = real.gatewayReachable;
/** Whether the stand-in answers: no gateway, and no test saying there is nothing. */
export const objectsStandIn = (env?: Record<string, string | undefined>): boolean => !gatewayReachable(env) && process.env.NO_OBJECTS !== "1";

export const consoleWorkspaceClient: typeof Real.consoleWorkspaceClient = (ctx, workspaceId, options = {}) => {
  if (MINTS.has(options.caller ?? "") && objectsStandIn(options.env)) return keepsAll as unknown as Real.WorkspaceObjectClient;
  if (ASKS.has(options.caller ?? "") && objectsStandIn(options.env)) {
    const outside = async (_path: string, links = false) => (links ? { ...rowsSay, linked: await shareLinksStandIn(ctx, workspaceId).linked(rowsSay.ids) } : rowsSay);
    return { grantFacts: { named: async () => rowsSay, outside } } as unknown as Real.WorkspaceObjectClient;
  }
  if (LINKS.has(options.caller ?? "") && objectsStandIn(options.env)) return { shareLinks: shareLinksStandIn(ctx, workspaceId) } as unknown as Real.WorkspaceObjectClient;
  if (options.caller === "looks" && objectsStandIn(options.env)) return looksStandIn(workspaceId) as unknown as Real.WorkspaceObjectClient;
  return real.consoleWorkspaceClient(ctx, workspaceId, options);
};
