// One contract for the signed-in folder endpoint and MCP fetch. No schema
// registration: keys name top-level properties in the Markdown reader.
const path = "/files/folder-notes";
const object = v => v !== null && typeof v === "object" && [null, Object.prototype].includes(Object.getPrototypeOf(v));
const field = key => typeof key === "string" && key.length <= 128 && key.trim().length > 0 && !/[\x00-\x1f]/.test(key);
const scalar = v => (typeof v === "string" && v.length <= 512) || Number.isFinite(v) || typeof v === "boolean";
const valid = (ok, message) => { if (!ok) throw new TypeError(message); };
const operators = new Set(["eq", "ne", "lt", "lte", "gt", "gte", "contains", "exists"]);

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
  valid(object(input) && Object.keys(input).every(k => ["where", "sort", "limit", "cursor", "select", "diagnose"].includes(k)), "Invalid note query");
  valid(input.diagnose === undefined || typeof input.diagnose === "boolean", "Expected a boolean diagnose flag");
  const { where = {}, sort = {}, limit = 25, cursor, select } = input;
  valid(object(where) && Object.keys(where).length <= 12 && Object.keys(where).every(field), "Expected at most 12 property filters");
  valid(object(sort) && Object.keys(sort).length <= 1 && Object.keys(sort).every(k => field(k) && ["asc", "desc"].includes(sort[k])), "Sort one property asc or desc");
  valid(Number.isInteger(limit) && limit >= 1 && limit <= 100, "Limit must be 1 to 100");
  valid(cursor === undefined || (typeof cursor === "string" && /^[1-9]\d{0,3}\.[a-f0-9]{64}$/.test(cursor)), "Invalid cursor");
  valid(select === undefined || (Array.isArray(select) && select.length <= 32 && Array.from(select).every(field)), "Select up to 32 properties");
  return {
    where: Object.fromEntries(Object.keys(where).sort().map(key => [key, conditions(where[key])])),
    sort, limit, ...(input.diagnose ? { diagnose: true } : {}), ...(select === undefined ? {} : { select }), ...(cursor === undefined ? {} : { cursor }),
  };
}

// Reserve a four-digit position and the snapshot digest even on page one.
export function fitsQuery(folder, query) {
  const body = { folder, query: { ...query, cursor: "1999." + "a".repeat(64) } };
  return new TextEncoder().encode(JSON.stringify(body)).length <= 4096;
}

function request(input) {
  valid(object(input), "Expected a folder query");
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
    return { name: "fetch", arguments: { id: folder + "/", args: { query } } };
  },
  async call(send, input) {
    const page = await send(path, request(input));
    if (page?.kind !== "noteQuery" || !Array.isArray(page.rows) ||
        !(page.nextCursor === null || typeof page.nextCursor === "string")) {
      throw new Error(typeof page?.error === "string" ? page.error : "note_query_unavailable");
    }
    return page;
  },
});

export function createDataClient(send) {
  return {
    table: folder => ({
      async query(options = {}) {
        valid(object(options) && !Object.hasOwn(options, "folder"), "Expected query options");
        return queryNotes.call(send, { ...options, folder });
      },
    }),
  };
}
