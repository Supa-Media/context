import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { json, stringField } from "../gatewayAuth";
import type { SearchAnsweredBy, SearchRefresh, SearchRefreshWork } from "../searchTiming";
import { isActorId, validHits } from "../searchTimingIds";

const ANSWERED_BY: ReadonlySet<string> = new Set(["fast", "index", "scan", "none", "failed"]);
const REFRESH: ReadonlySet<string> = new Set(["none", "listed", "rechecked", "found", "failed"]);

/** A refresh's counts, kept only when all four are as a listing reports them. */
function refreshWorkOf(value: unknown): SearchRefreshWork | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const w = value as Record<string, unknown>;
  const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!count(w.touched) || !count(w.removed) || !count(w.pending) || typeof w.truncated !== "boolean") return undefined;
  // `pages` and `objects` arrived after the first four; an older gateway omits them.
  const pages = w.pages === undefined ? undefined : count(w.pages) ? (w.pages as number) : undefined;
  const objects = w.objects === undefined ? undefined : count(w.objects) ? (w.objects as number) : undefined;
  return {
    touched: w.touched as number,
    removed: w.removed as number,
    pending: w.pending as number,
    truncated: w.truncated,
    ...(pages === undefined ? {} : { pages }),
    ...(objects === undefined ? {} : { objects }),
  };
}

/** The optional fields a gateway timing may carry, each already checked. */
export interface SearchTimingFields {
  surface: "ai" | "app";
  refresh?: SearchRefresh;
  refreshWork?: SearchRefreshWork;
  who?: "ai" | "tex";
  actor?: string;
  hits?: string[];
}

/**
 * The optional fields of a gateway timing. Anything malformed is dropped and
 * the row is still recorded: `surface: "app"` (the app's own search, routed
 * through the gateway) keeps no quality fields at all; `who` needs an actor
 * to be opened by, so it is dropped with the actor it could not pair with.
 * `refresh` is kept on both, and only when it is one of the four outcomes.
 */
export function searchTimingFields(body: Record<string, unknown>): SearchTimingFields {
  const refresh = typeof body.refresh === "string" && REFRESH.has(body.refresh) ? (body.refresh as SearchRefresh) : undefined;
  const work = refreshWorkOf(body.refreshWork);
  const kept = {
    ...(refresh === undefined ? {} : { refresh }),
    ...(work === undefined ? {} : { refreshWork: work }),
  };
  if (body.surface === "app") return { surface: "app", ...kept };
  const actor = isActorId(body.actor) ? body.actor : undefined;
  const who = (body.who === "ai" || body.who === "tex") && actor !== undefined ? body.who : undefined;
  const hits = validHits(body.hits);
  return {
    surface: "ai",
    ...kept,
    ...(who === undefined ? {} : { who }),
    ...(actor === undefined ? {} : { actor }),
    ...(hits === undefined ? {} : { hits }),
  };
}

// A burst shares its first row's workspace. Never accept another identity,
// quality pair or free text in a subsequent row.
function extraTiming(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const { surface, answeredBy, found, ms } = row;
  if (Object.keys(row).some(key => !["surface", "answeredBy", "found", "ms", "refresh", "refreshWork"].includes(key)) ||
      (surface !== "ai" && surface !== "app") || typeof answeredBy !== "string" || !ANSWERED_BY.has(answeredBy) ||
      typeof found !== "boolean" || typeof ms !== "number") return null;
  const { refresh, refreshWork } = searchTimingFields(row);
  return { surface: surface as "ai" | "app", answeredBy: answeredBy as SearchAnsweredBy, found, ms,
    ...(refresh === undefined ? {} : { refresh }), ...(refreshWork === undefined ? {} : { refreshWork }) };
}

/**
 * `POST /gateway/search-timing` — how long an AI client's search took, for the
 * search timing log (`functions/searchTimings.ts`).
 *
 * Behind the gateway's own secret, like `/gateway/usage`, and for the same
 * reason the workspace id is taken as given: the gateway has just resolved a
 * grant to get it, and an id for a workspace that does not exist writes
 * nothing. What crosses is a workspace id, a word from a closed list, a
 * boolean, a number, and the opaque keyed MACs of `search/quality.js`, which Convex cannot reverse. No query,
 * no path, no count of anything in the workspace.
 *
 * **A failure here is answered 200**, `/gateway/usage`'s rule: the gateway
 * sends this behind its own response, and a timing is never worth a retry.
 *
 * Since 2026-12-31 (SUPA-93) the current gateway no longer calls this route;
 * it stays temporarily for older gateways during deploy.
 */
export async function gatewaySearchTimingHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const workspaceId = stringField(body, "workspaceId");
  const answeredBy = stringField(body, "answeredBy");
  const { found, ms } = body;
  if (
    workspaceId === null ||
    answeredBy === null ||
    !ANSWERED_BY.has(answeredBy) ||
    typeof found !== "boolean" ||
    typeof ms !== "number"
  ) {
    return json({ recorded: false });
  }
  const fields = searchTimingFields(body);
  const more = [];
  if (body.more !== undefined) {
    if (!Array.isArray(body.more) || body.more.length > 9 ||
        body.actor !== undefined || body.who !== undefined || body.hits !== undefined) return json({ recorded: false });
    for (const row of body.more) {
      const timing = extraTiming(row);
      if (!timing) return json({ recorded: false });
      more.push(timing);
    }
  }
  try {
    await ctx.runMutation(internal.functions.searchTimings.record, {
      // Checked by the mutation's own validator: a malformed id is a refused
      // call, not a stored row.
      workspaceId: workspaceId as Id<"workspaces">,
      surface: fields.surface,
      ...(more.length ? { more } : {}),
      answeredBy: answeredBy as SearchAnsweredBy,
      found,
      ms,
      ...(fields.refresh === undefined ? {} : { refresh: fields.refresh }),
      ...(fields.refreshWork === undefined ? {} : { refreshWork: fields.refreshWork }),
      ...(fields.who === undefined ? {} : { who: fields.who }),
      ...(fields.actor === undefined ? {} : { actor: fields.actor }),
      ...(fields.hits === undefined ? {} : { hits: fields.hits }),
    });
    return json({ recorded: true });
  } catch {
    return json({ recorded: false });
  }
}
