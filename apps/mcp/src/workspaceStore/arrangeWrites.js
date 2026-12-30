/**
 * `ws.write.arrange`: how one folder's rows are drawn, written to the object's own rows: the order a person dragged
 * them into (`order`, in steps of ten), and the folder's Sort setting (`sort`). The control plane calls it for a
 * workspace whose tree Convex no longer copies (`apps/convex/functions/lib/nodes/arrangeInObject.ts`;
 * `docs/decisions/app-and-console/folder-sort.md`): a row made since has no Convex copy to order.
 *
 * The caller is judged here, by the object's rules. A folder it cannot see answers as an absent one; a row it cannot
 * see is not written to and not named, so it keeps the place it had; a row already so is not written again. Nothing goes to the mirror: an order takes no
 * access away, and the answer's `touched` paths tell the open trees.
 */

import listingSort from "../../../../packages/shared/src/listingSort.cjs";
import { HOMES } from "./api.js";
import { folderVisibleAtScope } from "./listing.js";
import { judgeOf } from "./treeWrites.js";
import { WriteOpRefused } from "./writeRefusal.js";

/** Rows one call may order, as `folderOrder.ts` `FOLDER_ORDER_MAX`. */
export const ARRANGE_MAX = 500;
/** Folders beneath whose own setting one call may clear, as `folderSort.ts` `FOLDER_SORT_INSIDE_MAX`. */
export const ARRANGE_INSIDE_MAX = 2_000;
/** The step between two neighbours' `order`, as `folderOrder.ts` `ORDER_STEP`. */
const ORDER_STEP = 10;
/** The highest code point, so `prefix .. prefix + END` is every path under `prefix`. */
const END = "\u{10FFFF}";

const NOT_FOUND = Object.freeze({ answer: Object.freeze({ ok: false, code: "NOT_FOUND" }), change: null, narrows: false });
const NOT_HOME = Object.freeze({ answer: Object.freeze({ ok: false, code: "NOT_HOME" }), change: null, narrows: false });
const TOO_MANY = Object.freeze({ answer: Object.freeze({ ok: false, code: "TOO_MANY" }), change: null, narrows: false });

const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

function checked(body) {
  if (body.folder !== "" && !text(body.folder)) throw new WriteOpRefused("an arrangement names its folder");
  if (body.order === undefined && body.sort === undefined && body.inside !== true) throw new WriteOpRefused("an arrangement changes something");
  if (body.order !== undefined) {
    const { order } = body;
    if (!Array.isArray(order) || order.length > ARRANGE_MAX || !order.every(text)) throw new WriteOpRefused(`an order is a list of up to ${ARRANGE_MAX} paths`);
    if (new Set(order).size !== order.length || order.some((path) => parentOf(path) !== body.folder)) {
      throw new WriteOpRefused("each row sits directly in the folder being ordered, once");
    }
  }
  if (body.sort !== undefined) {
    if (body.sort !== null && !listingSort.isListingSort(body.sort)) throw new WriteOpRefused("not a way to sort");
    // The top level has no row: its setting is the workspace's, in the control plane.
    if (body.folder === "") throw new WriteOpRefused("the top level's sort is the workspace's");
  }
  if (body.inside !== undefined && typeof body.inside !== "boolean") throw new WriteOpRefused("inside is true or false");
  if (body.groups !== undefined && !(Array.isArray(body.groups) && body.groups.every((group) => typeof group === "string"))) throw new WriteOpRefused("groups are a list of names");
  if (body.userId !== undefined && body.userId !== null && !text(body.userId)) throw new WriteOpRefused("a user id is text");
}

/** The live folders beneath `folder` (`""`: all) with a setting of their own, one past the most a call clears. */
function heldInside(sql, folder) {
  const beneath = folder === "" ? { where: "", binds: [] } : { where: "AND path > ? AND path < ?", binds: [`${folder}/`, `${folder}/${END}`] };
  return sql
    .exec(`SELECT id, path FROM ws_rows WHERE gone = 0 AND kind = 'folder' AND sort IS NOT NULL ${beneath.where} ORDER BY path LIMIT ?`, ...beneath.binds, ARRANGE_INSIDE_MAX + 1)
    .toArray();
}

function arrange(ctx, body) {
  checked(body);
  // A call that crossed the workspace leaving its object: written here, it would be marked and then outlast every
  // order the control plane is given from now on (`rows.js` `arrange`).
  if (ctx.rows.home() !== HOMES.OBJECT) return { ...NOT_HOME };
  const judge = judgeOf(ctx, body);
  if (judge.parsed === null) return { ...NOT_FOUND };
  const seesFolder = (path) => folderVisibleAtScope(path, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  const { folder } = body;
  const own = folder === "" ? null : ctx.lookupLive(folder);
  if (folder !== "" && (own?.kind !== "folder" || !seesFolder(folder))) return { ...NOT_FOUND };

  const inside = body.inside === true ? heldInside(ctx.sql, folder) : [];
  if (inside.length > ARRANGE_INSIDE_MAX) return { ...TOO_MANY };

  const touched = [];
  const write = (id, path, fields) => {
    if (ctx.rows.arrange(id, fields)) touched.push(path);
  };
  (body.order ?? []).forEach((path, index) => {
    const row = ctx.lookupLive(path);
    if (row === null || !(row.kind === "folder" ? seesFolder(path) : judge.sees({ path }))) return;
    write(row.id, path, { order: index * ORDER_STEP });
  });
  if (body.sort !== undefined) write(own.id, folder, { sort: body.sort });
  for (const row of inside) if (seesFolder(row.path)) write(row.id, row.path, { sort: null });
  return { answer: { ok: true, written: touched.length }, change: null, narrows: false, touched };
}

export const ARRANGE_WRITE_OPS = Object.freeze({ "ws.write.arrange": arrange });
