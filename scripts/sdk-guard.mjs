/** Compare real gateway inventories with SDK definitions, never with a hand-entered SDK count. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { APP_ROUTES } from "../apps/mcp/src/http/appRoutes.js";
import { MACHINE_APP_PATHS } from "../apps/mcp/src/machines/appRoutes.js";
import { FILE_OP_PATHS } from "../apps/mcp/src/live/fileOpsRoute.js";
import { TEX_PAGE_PATHS } from "../apps/mcp/src/http/texPage/serve.js";
import { TEX_COMPUTER_PATHS } from "../apps/mcp/src/http/texComputer.js";
import { baseToolDefinitions } from "../apps/mcp/src/tools/schemas.js";
import { ACTIONS } from "../apps/mcp/src/tools/v2/actions.js";
import { bundledApps } from "../apps/mcp/src/apps/catalog.js";
import { appReadName } from "../packages/sdk/appId.js";
import { validateArguments } from "../apps/mcp/src/toolArguments.js";
import capabilities from "../packages/shared/src/texContract/capabilities.cjs";
import * as sdk from "../packages/sdk/index.js";
import * as data from "../packages/sdk/data.js";
import * as operations from "../packages/sdk/operations.js";
import { brokenPromises } from "../packages/sdk/offers.js";
import { LIST as offeredList } from "./sdk-offers.mjs";
import { NOTE_READ_PATH } from "../apps/mcp/src/live/noteReadRoute.js";
import { NOTE_READ_MANY_PATH } from "../apps/mcp/src/live/noteReadManyRoute.js";
import { MAIL_NOTES_PATH } from "../apps/mcp/src/live/mailNotesRoute.js";
import { FOLDER_NOTES_PATH } from "../apps/mcp/src/live/folderNotesRoute.js";
import { translateFetch } from "../apps/mcp/src/tools/v2/searchFetch.js";
import { FETCH_ACTIONS } from "../apps/mcp/src/orient/searchFetchActions.js";
const { propertyEdit, queryNotes } = sdk;

const { APP_SCREENS } = createRequire(import.meta.url)("./app-screens.cjs");
const baseline = "scripts/sdk-legacy.json";
export const legacy = JSON.parse(readFileSync(baseline, "utf8"));
const consoleRoot = "apps/mobile/features/console/";
const botClient = consoleRoot + "botServer/useBotRunIO.ts";
export const sdkBindings = [
  { ...propertyEdit, client: [consoleRoot + "files/listBlock/writeProperty.ts", "propertyEdit", "apply"] },
  { ...queryNotes, client: ["apps/mobile/features/offline/gatewayFolderNotes.ts", "queryNotes", "call"] },
  ...["readNote", "readNotes"].map(symbol => ({ ...sdk[symbol], client: [consoleRoot + "files/gatewayNoteRead.ts", symbol, "call"] })),
  ...["botKey", "botEnvironmentStatus", "botEnvironmentDisconnect", "botEnvironmentOpenRouterShare", "botLoginsStatus", "botLoginsApprove", "botLoginsWithdraw", "botRestart"].map(symbol => ({ ...sdk[symbol], client: [botClient, symbol, "call"] })),
  { ...sdk.moveNoteAcross, client: [consoleRoot + "files/fileBrowser/moveAcross.ts", "moveNoteAcross", "call"] },
  { ...sdk.hostOnServer, client: [consoleRoot + "storage/serverDoor.ts", "hostOnServer", "call"] },
  ...["mailLater", "mailArchive", "mailBringBack"].map(symbol => ({ ...sdk[symbol], client: ["packages/mail/screens/app/live/liveApi.ts", symbol, "call"] })),
];
// Reads only an app's screens ask for (`agent` in its manifest), and the file that asks.
export const appReads = {
  "app:projects.unreached": consoleRoot + "files/folderPage/appHost/unreachedSteps.ts",
  "app:areas.stopping": consoleRoot + "plugins/routineStops.ts",
  "app:organization.stopping": consoleRoot + "plugins/routineStops.ts",
  "app:bots.stopping": consoleRoot + "plugins/routineStops.ts",
};
export const declaredReads = new Map(bundledApps.flatMap(({ manifest }) => manifest.actions.filter(action => action.agent)
  .map(action => [appReadName(manifest.id, action.id), { app: manifest.id, action: action.id, agent: action.agent }])));
// This existing human-only step predates the SDK. New handoffs need both
// a client binding here and the documented workaround in the capability list.
const existingHandoff = "route:/machines/app/answer";
const tools = baseToolDefinitions();
const routes = [MAIL_NOTES_PATH, NOTE_READ_PATH, NOTE_READ_MANY_PATH, FOLDER_NOTES_PATH, ...APP_ROUTES.keys(), ...MACHINE_APP_PATHS, ...FILE_OP_PATHS, ...TEX_PAGE_PATHS, ...TEX_COMPUTER_PATHS];
const human = new Map();
for (const capability of capabilities.CAPABILITIES) {
  for (const item of capability.cant) {
    for (const path of item.appRoutes ?? []) {
      if (!item.workaround?.text?.trim() || !item.what?.trim()) throw Error("missing handoff for " + path);
      human.set("route:" + path, item.workaround.text);
    }
  }
}

export function inventory(definitions = tools) {
  const ids = [...routes.map(path => "route:" + path), ...declaredReads.keys()];
  if (FETCH_ACTIONS.some(row => row.action === "list" && row.args.includes("query"))) ids.push("fetch.list");
  for (const name of ["note", "notes"]) {
    if (FETCH_ACTIONS.some(row => row.action === name)) ids.push("fetch." + name);
  }
  for (const [family, actions] of Object.entries(ACTIONS)) {
    for (const action of Object.keys(actions)) ids.push(family + "." + action);
  }
  // A transport may carry both legacy and SDK operations. Keep it as its own entry.
  for (const { name, inputSchema } of definitions) {
    const id = "tool:" + name;
    ids.push(id);
    function visit(prefix, schema) {
      if (prefix === "tool:list_notes.query") {
        const app = schema.properties?.app;
        if (app?.type !== "string" || app.minLength !== 1 || app.maxLength !== 32 || app.enum !== undefined) {
          throw Error("invalid query app ID schema");
        }
      }
      if (schema.items) {
        const items = Array.isArray(schema.items) ? schema.items : [schema.items];
        for (const item of items) visit(prefix + "[]", item);
      }
      for (const [key, child] of Object.entries(schema.properties ?? {})) {
        const name = prefix + "." + key;
        if (prefix === "tool:write_note" || (prefix === "tool:list_notes" && key !== "prefix")) ids.push(name);
        if (key === "action" || key === "op") {
          for (const value of child.enum ?? []) ids.push(prefix + "." + value);
        }
        visit(name, child);
      }
    }
    visit(id, inputSchema);
    // A move between workspaces is the same tool told both ends.
    if (name === "move_note" && inputSchema.properties?.destination_context) ids.push(id + ".across");
  }
  return ids.sort();
}

function unique(values, kind) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) throw Error("duplicate " + kind + ": " + value);
    seen.add(value);
  }
  return seen;
}

export function inspectSdk({ entries = inventory(), previous = legacy, bindings = sdkBindings, reads = appReads, declared = declaredReads } = {}) {
  const current = unique(entries, "entry");
  const old = unique(legacy, "legacy entry");
  const ids = unique(bindings.map(b => b.id), "SDK id");
  const claimed = new Set();
  const known = new Set(previous);
  for (const id of old) {
    if (!known.has(id)) throw Error("legacy baseline grew: " + id);
    if (!current.has(id)) throw Error("remove retired legacy entry: " + id);
  }
  const paired = new Set();
  for (const binding of bindings) {
    const { agent, path, action, field, id } = binding;
    if (binding.handoff) {
      const route = "route:" + path;
      if (agent || !current.has(route) || !human.has(route) || typeof binding.call !== "function") {
        throw Error("missing human handoff for " + id);
      }
      paired.add(route);
      continue;
    }
    if (!id || !agent || typeof binding.mcp !== "function") throw Error("missing MCP binding for " + id);
    const family = agent.family + "." + agent.name;
    const tool = "tool:" + agent.tool;
    const exact = id === "notes.read" || id === "notes.readMany";
    const operation = exact ? tool : tool + "." + (action ?? field);
    if (exact) {
      const many = id === "notes.readMany";
      const sample = many ? { paths: ["team/a.md", "team/b.md"] } : { path: "team/a.md" };
      const request = binding.mcp(sample);
      const routed = translateFetch(request.arguments);
      if (request.name !== "fetch" || agent.family !== "fetch" || routed.name !== agent.tool || routed.action !== agent.name ||
          JSON.stringify(routed.arguments) !== JSON.stringify(sample)) throw Error("missing MCP mapping for " + id);
      if (path !== (many ? NOTE_READ_MANY_PATH : NOTE_READ_PATH) || typeof binding.call !== "function" ||
          binding.call((route, body) => route === path && JSON.stringify(body) === JSON.stringify(sample), sample) !== true) {
        throw Error("missing implementation for " + id);
      }
    } else if (agent.family === "fetch") {
      const sample = { folder: "products", limit: 3, app: "store_list" };
      const request = binding.mcp(sample);
      const routed = translateFetch(request.arguments);
      if (request.name !== agent.family || routed.name !== agent.tool || routed.action !== agent.name ||
          routed.arguments?.[field]?.limit !== 3 || routed.arguments[field].app !== sample.app ||
          binding.request(sample).query.app !== sample.app) throw Error("missing MCP mapping for " + id);
      if (typeof binding.call !== "function" || path !== FOLDER_NOTES_PATH) throw Error("missing implementation for " + id);
      // These selectors share the folder query's route, grant and client.
      // A new selector needs its own parity case before registration here.
      for (const op of ["count", "sum", "min", "max", "avg"]) {
        const entry = operation + ".aggregate." + op;
        if (!current.has(entry)) throw Error("missing " + entry);
        const aggregate = op === "count" ? { op } : { op, field: "price" };
        const input = { folder: "products", aggregate };
        const translated = translateFetch(binding.mcp(input).arguments);
        if (translated.name !== agent.tool || translated.arguments?.[field]?.aggregate?.op !== op ||
            binding.request(input).query.aggregate?.op !== op) throw Error("missing mapping for " + entry);
        paired.add(entry);
      }
    } else if (ACTIONS[agent.family]?.[agent.name]?.tool !== agent.tool || !capabilities.coveredActions().has(family)) {
      throw Error("missing MCP mapping for " + id);
    } else if (field ? typeof binding.apply !== "function" : typeof binding.call !== "function" || !(APP_ROUTES.has(path) || path === MAIL_NOTES_PATH)) {
      throw Error("missing implementation for " + id);
    }
    if (claimed.has(operation)) throw Error("duplicate binding: " + operation);
    claimed.add(operation);
    for (const key of [family, tool, operation, ...(path ? ["route:" + path] : [])]) {
      if (!current.has(key)) throw Error("missing " + key + " for " + id);
      paired.add(key);
    }
    if (old.has(operation)) throw Error("remove migrated legacy entry: " + operation);
  }
  for (const [id, file] of Object.entries(reads)) {
    const { app, action, agent } = declared.get(id) ?? {};
    if (!app || !current.has(id)) throw Error("missing app read " + id);
    const tool = tools.find(({ name }) => name === agent.tool);
    if (!tool || validateArguments(tool.inputSchema, agent.args)) throw Error("missing agent call for " + id);
    if (!callsSdk(file, readFileSync(file, "utf8"), "readApp", "call", { app, action })) throw Error("missing SDK client for " + id);
    paired.add(id).add("route:" + sdk.readApp.path);
  }
  for (const id of current) {
    if (!old.has(id) && !paired.has(id) && !(id === existingHandoff && human.has(id))) throw Error("unregistered SDK entry: " + id);
  }
  for (const operation of bindings) {
    const { id, client } = operation;
    const [file, symbol, method] = client ?? [];
    const exported = sdk[symbol];
    if (!file || exported?.id !== id || exported.mcp !== operation.mcp ||
        !["apply", "request", "call"].includes(method) || typeof exported[method] !== "function" || !callsSdk(file, readFileSync(file, "utf8"), symbol, method)) throw Error("missing SDK client for " + id);
  }
  return { sdk: [...ids, ...Object.keys(reads)], human: [...human].map(([key, why]) => key + " — " + why), legacy: [...old].sort() };
}

// Require an actual invocation of the named import at the registered site.
// `named` are the words the call's second argument has to spell out.
// A parity test still has to show that the result reaches the right handler.
export function callsSdk(path, source, symbol, method, named = {}) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false);
  const imported = file.statements.some(n => ts.isImportDeclaration(n) &&
    (n.moduleSpecifier.text === "@context/sdk" ||
      (n.moduleSpecifier.text === "@context/sdk/data" && Object.hasOwn(data, symbol) && data[symbol] === sdk[symbol]) ||
      (n.moduleSpecifier.text === "@context/sdk/operations" && Object.hasOwn(operations, symbol) && operations[symbol] === sdk[symbol])) &&
    !n.importClause?.isTypeOnly && n.importClause?.namedBindings?.elements?.some(spec =>
      !spec.isTypeOnly && !spec.propertyName && spec.name.text === symbol));
  const spells = (n, key, value) => ts.isObjectLiteralExpression(n ?? file) && n.properties.some(p =>
    ts.isPropertyAssignment(p) && p.name.getText(file) === key && ts.isStringLiteralLike(p.initializer) && p.initializer.text === value);
  const visit = n => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
    Object.entries(named).every(([key, value]) => spells(n.arguments[1], key, value)) &&
    ts.isIdentifier(n.expression.expression) && n.expression.expression.text === symbol && n.expression.name.text === method
    || ts.forEachChild(n, visit);
  return Boolean(imported && visit(file));
}

// Inspect real syntax, including an extra call in an existing module. This catches
// direct client I/O. Local view state and arbitrary custom wrappers need review.
export function directCalls(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false);
  const calls = [];
  const nameOf = n => ts.isIdentifier(n) ? n.text : ts.isPropertyAccessExpression(n) ? n.name.text : "";
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const name = nameOf(node.expression);
      const first = node.arguments[0];
      if (["fetch", "postDataSync", "useQuery", "useMutation", "useAction"].includes(name) ||
          (["query", "action", "mutation"].includes(name) && first?.getText(file).startsWith("api."))) {
        calls.push(name + "(" + (first?.getText(file).replace(/\s+/g, "") ?? "") + ")");
      }
      if (first && ts.isObjectLiteralExpression(first) && ["send", "ask", "run", "request", "stringify"].includes(name)) {
        for (const prop of first.properties) {
          if (ts.isPropertyAssignment(prop) && ["action", "ask"].includes(prop.name.text) &&
              ts.isStringLiteralLike(prop.initializer)) calls.push(name + ":" + prop.initializer.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls;
}

export function additions(before, after) {
  const left = [...before];
  return after.filter(call => {
    const i = left.indexOf(call);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** The console, and every file of an app (a package with a `manifest.js`, or with screens of its own: `app-screens.cjs`) but its tests: a call can't hide in its rules. */
export const asksThroughSdk = (path, isApp = name => existsSync("packages/" + name + "/manifest.js") || APP_SCREENS.includes("packages/" + name + "/screens")) => {
  const [, name, rest] = /^packages\/([^/]+)\/(.*)$/.exec(path) ?? [];
  return name === undefined || name.startsWith("app-") || (isApp(name) && !rest.startsWith("tests/"));
};

/** Where each moved file came from, by its new path, out of `git diff --name-status -z -M`. A copy leaves the first in place, so it isn't a move. */
export function movedFrom(status) {
  const fields = status.split("\0"), moved = new Map();
  for (let i = 0; i < fields.length - 1; i += /^[RC]/.test(fields[i]) ? 3 : 2) {
    if (fields[i].startsWith("R")) moved.set(fields[i + 2], fields[i + 1]);
  }
  return moved;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const READABLE = /\.[cm]?[jt]sx?$/, UNSHIPPED = /\/(?:__tests__|e2e|test|fixtures)\/|\.(test|spec)\./;
/** A call that names the server function it asks (`useAction(api.functions.files.readNoteImage)`), so the same text is the same request. */
const named = call => /^\w+\(api\.functions\.[\w.]+\)$/.test(call);

/**
 * The calls each file gained, less the ones another file gave up: `changes` is each file's path and its calls before and
 * after. Only a call that names its server function may change files, one for one, so a request can't be copied or made up.
 * Put a file the guard doesn't hold first: a call that went there has been used up.
 */
export function gained(changes) {
  const lost = changes.flatMap(({ before, after }) => additions(after, before)).filter(named);
  return changes.flatMap(({ path, before, after }) => additions(before, after).filter(call => {
    const i = lost.indexOf(call);
    if (i >= 0) lost.splice(i, 1);
    return i < 0;
  }).map(call => ({ path, call })));
}

export function checkClients(base) {
  const paths = ["apps/mobile/features", "apps/mobile/app", "apps/desktop/src", "packages"];
  const list = filter => git("diff", "--no-renames", "--name-only", "--diff-filter=" + filter, "-z", base, "--", ...paths).split("\0").filter(path => READABLE.test(path) && !UNSHIPPED.test(path));
  const moved = movedFrom(git("diff", "--name-status", "-M", "-z", base, "--", ...paths));
  const existing = new Set(git("ls-tree", "-r", "-z", "--name-only", base, "--", ...paths).split("\0"));
  const was = path => directCalls(path, git("show", base + ":" + path));
  // A moved file is held to what it asked before the move: the same calls pass, a new one does not.
  const read = path => {
    const from = existing.has(path) ? path : moved.get(path);
    return { path, before: from ? was(from) : [], after: directCalls(path, readFileSync(path, "utf8")) };
  };
  const [held, loose] = [true, false].map(side => list("AM").filter(path => asksThroughSdk(path) === side));
  const changes = held.map(read);
  let added = changes.flatMap(({ path, before, after }) => additions(before, after).map(call => ({ path, call })));
  // Only a call that may have come from elsewhere is worth reading the rest for: what was deleted, but not a moved file's old path.
  if (added.length > 0 && added.every(({ call }) => named(call))) {
    const from = new Set(moved.values());
    const gone = list("D").filter(path => asksThroughSdk(path) && !from.has(path)).map(path => ({ path, before: was(path), after: [] }));
    const elsewhere = loose.map(read).map(({ path, before, after }) => ({ path, before: [], after: additions(before, after) }));
    added = gained([...elsewhere, ...gone, ...changes]).filter(({ path }) => asksThroughSdk(path));
  }
  if (added.length) throw Error(added[0].path + ": new direct call (" + added[0].call.split("(")[0] + "). Use a registered SDK action and host transport.");
}

/** What apps offered each other on `base` still has to be offered (`packages/sdk/offers.js`). */
export function checkOffers(base, read = git, now = JSON.parse(readFileSync(offeredList, "utf8"))) {
  if (!read("ls-tree", "--name-only", base, "--", offeredList).trim()) return;
  const broken = brokenPromises(JSON.parse(read("show", base + ":" + offeredList)), now);
  if (broken.length) throw Error(broken.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.BASE_SHA;
  const previous = base && git("ls-tree", "--name-only", base, "--", baseline).trim()
    ? JSON.parse(git("show", base + ":" + baseline)) : legacy;
  const report = inspectSdk({ previous });
  if (base) {
    checkClients(base);
    checkOffers(base);
  }
  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else for (const [name, rows] of Object.entries(report)) {
    console.log(name + " (" + rows.length + ")");
    if (name !== "legacy" || process.argv.includes("--all")) for (const row of rows) console.log("  " + row);
  }
}
