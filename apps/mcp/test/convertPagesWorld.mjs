/**
 * The workspace `convertPages.test.mjs` and `convertPagesUndo.test.mjs` run in: the gateway's own door over a real
 * workspace object (`mailActWorld.mjs`), beside a stand-in for the control plane that does what a move needs of it.
 * A link repair is the rewriter the control plane runs (`packages/shared/src/links.ts`), over the workspace's notes and
 * with the arguments `apps/convex/functions/lib/fileOps/references.ts` gives it. Everything here is made up.
 */

import assert from "node:assert/strict";
import { indexByName } from "../../../packages/shared/src/links.ts";
import { rewriteLinks } from "../../../packages/shared/src/linkRewrite.ts";
import { seedAccess } from "../src/benchWorld/access.js";
import { actorFor } from "../src/context/identity.js";
import { addForwarding } from "../src/forwarding.js";
import { withAreaLine } from "../src/moves/areaLines.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { toolConvertPages } from "../src/tools/convertPages.js";
import { toolReadNote } from "../src/tools/notes/read.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { pageCopies } from "../src/workspaceStore/pageCopies.js";
import { actWorld } from "./mailActWorld.mjs";

export const ON = { CONTEXT_PAGE_CONVERSION: "on" };
export const page = (title, body = "") => `---\ntitle: ${title}\nskill: pages-0000aaaa\ntheme: dusk\n---\n# ${title}\n\nWe meet at noon.\n\n\`\`\`compare Quotes\n- Grill House: $42 | Private room\n- Lantern: $48 | Open late\n\`\`\`\n${body}`;

export const DINNER = "areas/plans/dinner.page.md";
export const SECRET = "areas/plans/secret-offer.page.md";
export const copyAt = (path) => `archive/pages/${path}`;
export const noteAt = (path) => path.replace(/\.page\.md$/, ".md");

/** The workspace's object the control plane below answers for, one test at a time. */
let team = null;
/** The control plane a real workspace has beside its object: it takes the object's changes, and keeps where notes went. */
const away = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname;
  if (path === "/gateway/access/mirror" || path === "/gateway/rows/mirror") return Response.json({ applied: true, ok: true });
  if (path === "/gateway/tree/touch") {
    const { forwarding } = await request.json();
    const held = team.forwarding.held();
    if (Array.isArray(forwarding)) team.forwarding.put({ version: held.version + 1, entries: addForwarding(held, forwarding).entries });
    return Response.json({ ok: true });
  }
  return await away(input, init);
};

export async function world(pages = { [DINNER]: page("Dinner") }, settings = ON) {
  const w = await actWorld({ settings, capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true } });
  await w.put("archive/old-plan.md", "# Old plan\n");
  for (const [path, text] of Object.entries(pages)) await w.put(path, text);
  team = w.team;
  team.repairs = [];
  team.pageCopies ??= pageCopies(team.sql);
  team.forwarding.put({ version: 1, entries: [] });
  // Every folder here is the team's until somebody holds a note back; the object then decides access and moves itself.
  seedAccess(team, { bases: ["areas", "archive", "projects", "website", "tex", "bots", "inbox", "organization"].map((path) => ({ path, kind: "folder", base: "team" })) });
  const convert = async (args = {}, who = "nora") => {
    const said = await w.tool(who, "convert_pages", args);
    const json = said.text.indexOf("\n\n{");
    return { ...said, ...(json < 0 ? {} : JSON.parse(said.text.slice(json))) };
  };
  const read = (who, path) => w.tool(who, "read_note", { path });
  /** Made private by its owner, as a person would. */
  const hide = async (path) => {
    const said = await w.tool("nora", "set_visibility", { path, visibility: "private" });
    assert.equal(said.isError, false, said.text);
  };
  /** The tool on a request's own store, after `tweak` has changed it. */
  const direct = (args, tweak) => w.called("nora", {}, async (_request, store, session) => {
    const { rules, overrides } = await loadPrivacyState(store);
    store.actor = actorFor(session);
    tweak(store);
    return (await toolConvertPages(store, session.scope, rules, overrides, args)).content[0].text;
  });
  /** A save by Nora, past the checks made of a page. */
  const save = (path, content) => w.called("nora", {}, async (_request, store, session) => {
    const { rules, overrides } = await loadPrivacyState(store);
    store.actor = actorFor(session);
    const etag = /^etag: (\S+)$/m.exec((await toolReadNote(store, session.scope, rules, overrides, path)).content[0].text)[1];
    const saved = await toolWriteNote(store, session.scope, rules, overrides, { path, content, expected_etag: etag }, { pageAsWritten: true });
    assert.notEqual(saved.isError, true, saved.content[0].text);
  });
  /** From here on each rename the object makes queues a link repair, as the control plane queues one when told of it. */
  const queueRepairs = () => {
    const object = w.env.WORKSPACE_STORE.get(w.env.WORKSPACE_STORE.idFromName("workspace:wTeam"));
    const asked = object.fetch.bind(object);
    object.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname !== "/ws.write.move") return await asked(request);
      const { from, to } = await request.clone().json();
      const answer = await asked(request);
      if ((await answer.clone().json()).ok === true) team.repairs.push({ from, to });
      return answer;
    };
  };
  const paths = () => {
    const found = [];
    for (let after = null; ; ) {
      const page = team.rows.list({ after });
      found.push(...page.rows.filter((row) => row.kind === "file" && row.path.endsWith(".md")).map((row) => row.path));
      if (!page.after) return found;
      after = page.after;
    }
  };
  /**
   * The repair of `moves`, or of every rename the control plane made. With `inbound` it is the pass for a rename the
   * object made: only links to what moved follow. How many notes it changed.
   */
  const repair = async (moves = team.repairs.splice(0), { inbound = false } = {}) => {
    let changed = 0;
    for (const { from, to } of moves) {
      const renames = new Map([[from, to]]);
      const now = paths();
      const byName = indexByName(now.map((path) => (path === to ? from : path)));
      const held = team.forwarding.held().entries.flatMap((entry) => [entry.from, entry.to]);
      for (const path of now) {
        const text = w.textAt(path);
        const relative = path === to || held.includes(path) ? "keep" : "rooted";
        const where = inbound ? { fromPath: path, inbound: { relative, names: indexByName(now) } } : { fromPath: path === to ? from : path };
        const next = withAreaLine(rewriteLinks(text, { toPath: path, renames, byName, ...where }), text, renames);
        if (next === null) continue;
        await save(path, next.text);
        changed += 1;
      }
    }
    return changed;
  };
  return { ...w, convert, read, hide, direct, save, queueRepairs, repair };
}
