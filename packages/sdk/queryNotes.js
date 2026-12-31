import { isNotePath } from "../shared/src/fileKinds.cjs";
import { decodeSegment, normalizePath } from "../shared/src/texContract/notePath.cjs";
import { isAppId } from "./appId.js";

// One contract for the signed-in folder endpoint and MCP fetch. No schema
// registration: keys name top-level properties in the Markdown reader.
const path = "/files/folder-notes";
const object = v => v !== null && typeof v === "object" && [null, Object.prototype].includes(Object.getPrototypeOf(v));
const field = key => typeof key === "string" && key.length <= 128 && key.trim().length > 0 && !/[\x00-\x1f]/.test(key);
const scalar = v => (typeof v === "string" && v.length <= 512) || Number.isFinite(v) || typeof v === "boolean";
const valid = (ok, message) => { if (!ok) throw new TypeError(message); };
const operators = new Set(["eq", "ne", "lt", "lte", "gt", "gte", "contains", "exists"]);
const aggregates = ["count", "sum", "min", "max", "avg"];

function conditions(value) {
  if (scalar(value)) return { eq: value };
  valid(object(value) && Object.keys(value).length > 0, "Expected a property value or condition");
  for (const [op, operand] of Object.entries(value)) {
    valid(operators.has(op) && scalar(operand), "Invalid property operator or value");
    if (op === "exists") valid(typeof operand === "boolean", "exists requires a boolean");
    if (op === "contains") valid(typeof operand === "string", "contains requires text");
    if (["lt", "lte", "gt", "gte"].includes(op)) valid(typeof operand !== "boolean", "Compare a number or text");
  }
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function checkedQuery(input) {
  valid(object(input) && Object.keys(input).every(k => ["where", "sort", "limit", "cursor", "select", "diagnose", "aggregate", "linksTo", "app"].includes(k)), "Invalid note query");
  // A diagnostic hint only. Never used for access, query identity or quotas.
  valid(input.app === undefined || isAppId(input.app), "Invalid query app ID");
  valid(input.diagnose === undefined || typeof input.diagnose === "boolean", "Expected a boolean diagnose flag");
  const { linksTo, aggregate, where = {}, sort = {}, limit = aggregate ? 1 : 25, cursor, select = aggregate ? [] : undefined } = input;
  if (linksTo !== undefined) {
    valid(typeof linksTo === "string" && normalizePath(linksTo) === linksTo && isNotePath(linksTo) &&
      !linksTo.startsWith("@") && !linksTo.split("/").some(part => decodeSegment(part).startsWith(".")),
      "Expected a Markdown path in this workspace");
  }
  valid(object(where) && Object.keys(where).length <= 12 && Object.keys(where).every(field), "Expected at most 12 property filters");
  valid(object(sort) && Object.keys(sort).length <= 1 && Object.keys(sort).every(k => field(k) && ["asc", "desc"].includes(sort[k])), "Sort one property asc or desc");
  valid(Number.isInteger(limit) && limit >= 1 && limit <= 100, "Limit must be 1 to 100");
  valid(cursor === undefined || (typeof cursor === "string" && /^[1-9]\d{0,3}\.[a-f0-9]{64}$/.test(cursor)), "Invalid cursor");
  valid(select === undefined || (Array.isArray(select) && select.length <= 32 && Array.from(select).every(field)), "Select up to 32 properties");
  if (aggregate !== undefined) {
    valid(object(aggregate) && aggregates.includes(aggregate.op) &&
      Object.keys(aggregate).every(k => k === "op" || k === "field") &&
      (aggregate.op === "count" ? !Object.hasOwn(aggregate, "field") : field(aggregate.field)), "Invalid aggregate");
    valid(!input.diagnose && Object.keys(sort).length === 0 && limit === 1 && !cursor && select.length === 0,
      "Aggregates take only a filter");
  }
  return {
    ...(input.app ? { app: input.app } : {}),
    ...(linksTo ? { linksTo } : {}),
    ...(aggregate ? { aggregate: aggregate.op === "count" ? { op: "count" } : { op: aggregate.op, field: aggregate.field } } : {}),
    where: Object.fromEntries(Object.keys(where).sort().map(key => [key, conditions(where[key])])),
    sort, limit, ...(input.diagnose ? { diagnose: true } : {}), ...(select === undefined ? {} : { select }), ...(cursor === undefined ? {} : { cursor }),
  };
}

// Reserve a four-digit position and the snapshot digest even on page one.
export function fitsQuery(folder, query) {
  const body = { folder, query: { ...query, cursor: "1999." + "a".repeat(64) } };
  return new TextEncoder().encode(JSON.stringify(body)).length <= 4096;
}

/** A question about the notes an app's offered index holds, by its public name. The gateway knows what it covers (`apps/mcp/src/live/offerQuery.js`). */
function offerRequest({ offer, ...options }) {
  valid(typeof offer === "string" && offer.length <= 128 && isAppId(offer.split(".")[0]) && offer.includes("."), "Expected an offered index");
  valid(["folder", "cursor", "aggregate", "linksTo", "diagnose"].every(key => options[key] === undefined), "An offered index takes only a filter, a sort, a limit and columns");
  const body = { offer, query: checkedQuery(options) };
  valid(fitsQuery(offer, body.query), "Folder query exceeds 4 KiB");
  return body;
}

function request(input) {
  valid(object(input), "Expected a folder query");
  if (Object.hasOwn(input, "offer")) return offerRequest(input);
  const { folder, ...options } = input;
  valid(typeof folder === "string" && folder.trim() === folder && !folder.startsWith("@") && folder.length <= 513, "Expected a folder path");
  const name = folder.replace(/\/$/, "");
  valid(name && !name.split("/").some(part => !part || part.startsWith(".")), "Expected a folder path");
  const body = { folder: name, query: checkedQuery(options) };
  valid(fitsQuery(name, body.query), "Folder query exceeds 4 KiB");
  return body;
}

export const queryNotes = Object.freeze({
  id: "notes.query", path, field: "query",
  agent: { family: "fetch", name: "list", tool: "list_notes" },
  schema: {
    type: "object",
    description: "Query one folder. Example: {where:{price:{lt:50}},sort:{price:'asc'},limit:10}. Pass nextCursor as cursor for more.",
    properties: {
      app: { type: "string", minLength: 1, maxLength: 32, description: "Optional cost label. Start with a lowercase letter. Use lowercase letters, digits, underscores or hyphens." },
      linksTo: { type: "string", description: "Only notes linking to this exact Markdown path in the workspace." },
      aggregate: {
        type: "object", required: ["op"], additionalProperties: false,
        description: "Count matches or summarize one numeric field. Filter with where or linksTo. Read aggregate in the answer.",
        properties: { op: { type: "string", enum: aggregates }, field: { type: "string" } },
      },
      diagnose: { type: "boolean", description: "Suggest next steps from visible project lifecycles." },
      where: { type: "object" }, sort: { type: "object" },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      cursor: { type: "string" }, select: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  request,
  mcp(input) {
    const { folder, query } = request(input);
    // An assistant asks the app's own tool.
    valid(folder !== undefined, "Expected a folder path");
    return { name: "fetch", arguments: { id: folder + "/", args: { query } } };
  },
  async call(send, input) {
    const body = request(input);
    const aggregate = body.query.aggregate;
    const page = await send(path, body);
    if (page?.kind !== "noteQuery" || !Array.isArray(page.rows) ||
        !(page.nextCursor === null || typeof page.nextCursor === "string")) {
      throw new Error(typeof page?.error === "string" ? page.error : "note_query_unavailable");
    }
    if (aggregate) {
      const value = page.aggregate;
      const ok = aggregate.op === "count" ? Number.isSafeInteger(value) && value >= 0
        : Number.isFinite(value) || (value === null && aggregate.op !== "sum");
      if (!ok || page.rows.length || page.nextCursor !== null) throw new Error("aggregate_unavailable");
    }
    return page;
  },
});
