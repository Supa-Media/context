// A project with a step a seat checks, in a plain store: its sheet, its template and the seat's position.
import assert from "node:assert/strict";

import mail from "../../../packages/shared/src/mail.cjs";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { parseSheet } from "../src/sheets/csv.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { runAppTool } from "../src/apps/run.js";
import { appTool } from "../src/apps/tools.js";
import { withServedTree } from "./servedTree.mjs";

export const HEAD = "id:text,step:text,type:text,seat:text,owner:text,done when:text,check:text,state:text,by:text,at:text,link:text";
export const SHEET = [
  HEAD,
  "code,Build it,blocking,,Wren,built,,active,Wren,,https://github.com/example-org/example-repo/pull/12",
  "code-check,Code approved,subagent approval,cto,Wren,looks fine to me,,waiting,,,",
  "qa,Tested,subagent approval,nobody-here,Wren,works,,waiting,,,",
  "",
].join("\n");
const TEMPLATE = [
  "id:text,step:text,type:text,seat:text,owner:text,done when:text,check:text",
  "code-check,Code approved,subagent approval,cto,project builder,no serious finding,Read the code guide",
  "",
].join("\n");
const FOLDERS = ["projects", "organization"].map((prefix) => ({ prefix, visibility: "team" }));
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));
export const VERSION = "https://github.com/example-org/example-repo/pull/12 at 1a2b3c4d";
export const SHEET_PATH = "projects/gate/lifecycle.csv";
export const MAIL_PATH = "projects/gate/mail.md";

export function world() {
  const objects = new Map();
  const failing = new Map();
  const pinned = [];
  let etag = 0;
  /** `next(key)` answers `before` or `after` for a put that fails there: nothing stored, or stored with its answer lost. */
  const faults = { next: null };
  const keep = (key, value, options) => {
    const current = objects.get(key);
    if ((failing.get(key) ?? 0) > 0) {
      failing.set(key, failing.get(key) - 1);
      return null;
    }
    if (options.onlyIf?.absent && current) return null;
    if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
    const next = { etag: `e${(etag += 1)}`, text: typeof value === "string" ? value : new TextDecoder().decode(value) };
    objects.set(key, next);
    return { etag: next.etag };
  };
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "supa", name: "@wren", role: "editor" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, arrayBuffer: async () => new TextEncoder().encode(object.text).buffer } : null;
    },
    async put(key, value, options = {}) {
      const fault = faults.next?.(key);
      if (fault === "before") throw new Error("the save did not land");
      const saved = keep(key, value, options);
      if (fault === "after" && saved) throw new Error("the answer was lost");
      return saved;
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: objects.get(key).text.length, uploaded: new Date(0), etag: objects.get(key).etag })), truncated: false };
    },
  };
  const store = withPrivacyAuthority(withServedTree(base), { rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] }, setAccess: async (...asked) => (pinned.push(JSON.stringify(asked)), { ok: true, version: 2 }) });
  const put = (key, text) => objects.set(key, { etag: `e${(etag += 1)}`, text });
  put("projects/lifecycle.csv", TEMPLATE);
  put(SHEET_PATH, SHEET);
  put("projects/gate/about.md", "---\ntitle: Gate\nstatus: in progress\n---\n# Gate\n");
  put("organization/positions/cto/about.md", "---\ntitle: CTO\n---\n# CTO\n");
  const overrides = new PrivacyOverrides();
  const access = [store, "team", RULES, overrides];
  let clock = Date.parse("2026-12-28T15:00:00.000Z");
  const now = () => new Date((clock += 60_000)).toISOString();
  return {
    objects,
    failing,
    faults,
    pinned,
    access,
    pin: (path, tier) => overrides.set(path, tier),
    put,
    check: async (args) => {
      const call = { seat_check: { project: "gate", step: "code-check", ...args } };
      const [held, scope, rules, limits] = access;
      const result = await runAppTool(appTool("write_note", call), { store: held, scope, rules, overrides: limits, args: call, now });
      return { text: result.content.map((part) => part.text).join("\n"), isError: result.isError === true };
    },
    row: (id = "code-check") => parseSheet(objects.get(SHEET_PATH).text).rows.find((each) => each.id === id),
    lines: () => mail.parseMail(objects.get(MAIL_PATH)?.text ?? "").events.filter((event) => event.kind === "mail"),
  };
}

export const ticketIn = (said) => /"ticket":"([0-9a-f]+)"/.exec(said.text)[1];
export const started = async (w, version = VERSION) => {
  const said = await w.check({ op: "start", version });
  assert.equal(said.isError, false, said.text);
  return ticketIn(said);
};

/** A sheet of the newer shape: assignees and prerequisites, its reviews by `subagent:<seat>`. */
export const plan = [
  "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
  "mix,Mix,work,builder,30,done,,,clear,,projects/gate/mix.md",
  "venue,Venue,decision,@wren,5,pending,,Budget pending,signed,,",
  "code-check,Listen,review,subagent:cto,10,pending,mix,,no clipping,test headphones,",
  'show,Perform,work,position:producer,60,pending,"venue,code-check",,finished,,',
].join("\n");
