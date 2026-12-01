/**
 * STAFF SWITCHING ONE TEX CHAT BETWEEN PRODUCTION AND STAGING, FROM CONTEXT'S STAFF CONSOLE (Sayo, 2026-12-01).
 *
 * The route table, the roster of who may be on staging, the member check, the audit and the one-line notice a chat
 * gets when it moves are Tex's (its Photon bridge and `tex_dev route`). The staff console's People page asks Tex's
 * Worker through the gateway, which hands each call over its `TEXTING` binding as `lineRoutes({ token, ...call })`:
 *
 *   - `POST LINE_ROUTES_PATH` `{ op, ... }`, the bearer the person's own control-plane sign-in token, exactly as
 *     `STAFF_DATA_PATH` (`staffData.cjs`). The gateway decides nothing; Tex's Worker asks the control plane who that
 *     sign-in is (`functions/texLineAdmin:myStaffHandle`, answered only for staff, about its caller alone) and records
 *     them in the audit.
 *   - Ops: `list` `{}`: the chats on staging now; `switch` `{ to, phone }` for a person's 1:1 with Tex, or
 *     `{ to, groupKey }` for a group chat named by its key (the control plane's `textGroups.groupKey`).
 *
 * Answers are `{ status: "ok", data }`, `{ status: "refused" }` (not staff) or `{ status: "unavailable" }`. `data` is
 * `{ ok: true, ... }` or `{ ok: false, error }` with a sentence for staff when Tex said no (not on the roster, staging
 * not answering, or a deployment with no line, such as a preview). Only production's Tex has the line.
 */

const LINE_ROUTES_PATH = "/tex/line-routes";
const LINE_ROUTE_OPS = Object.freeze(["list", "switch"]);
const LINE_ROUTE_TARGETS = Object.freeze(["staging", "production"]);
const PHONE = /^\+[1-9][0-9]{6,14}$/;
const GROUP_KEY = /^[0-9a-f]{64}$/;

/** A switch call read strictly: `{ op: "list" }`, `{ op: "switch", to, phone }` or `{ op: "switch", to, groupKey }`; else null. */
function lineRouteRequest(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.op === "list") return { op: "list" };
  if (body.op !== "switch" || !LINE_ROUTE_TARGETS.includes(body.to)) return null;
  const phone = typeof body.phone === "string" && PHONE.test(body.phone) ? body.phone : null;
  const groupKey = typeof body.groupKey === "string" && GROUP_KEY.test(body.groupKey) ? body.groupKey : null;
  if ((phone === null) === (groupKey === null)) return null;
  return phone !== null ? { op: "switch", to: body.to, phone } : { op: "switch", to: body.to, groupKey };
}

module.exports = { LINE_ROUTES_PATH, LINE_ROUTE_OPS, LINE_ROUTE_TARGETS, lineRouteRequest };
