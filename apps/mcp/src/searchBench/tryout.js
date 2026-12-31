/**
 * The search try-out, `op: "try"` on `/tex-lab/bench` (`route.js`; Dev2, 2026-11-21: a Lab draft's search config next
 * to main's, run by the Lab's Search page and by `tex_dev`). One query runs twice, as the person: once on main's search
 * config and once on a draft's, each through `findNotes` with the store's timing reporter off, so a try-out is never a
 * real search and writes no timing point. The person's own store and session only: the caller's own grant, opened the
 * way the MCP door opens it, never another person's.
 *
 * Search is Context's, so its try-out is too: the Lab (in Supa-Media/tex) sends the draft's graph, or its search
 * config, and this answers. Nothing here is Tex's code.
 */

import { contextsFor } from "../context/identity.js";
import { loadPrivacyState } from "../privacy/state.js";
import { findNotes } from "../tools/search.js";
import { SEARCH_CONFIG, searchConfigProblems } from "../search/config/searchConfig.cjs";
import { searchConfigFromDraft } from "../search/config/labDraft.cjs";
import { attachContextOpener, onceEach } from "../http/contextOpener.js";
import { attachPinnedDoors } from "../http/pinnedDoors.js";
import { decorateRequestStore } from "../http/requestStore.js";
import { attachLinkCalls } from "../http/routing.js";
import { PINNED_CONTEXT_NAME } from "../orient/globalNote.js";
import { resolveSession, storeForSession } from "../session.js";
import { json } from "../http/responses.js";
import { SessionRefusal } from "../sessionPayload.js";

/** Longest query a try-out takes; a longer one is refused, not cut. */
export const MAX_SEARCH_QUERY = 300;
/** Most workspaces one try-out may name (`only`), as the app's search takes. */
const MAX_ONLY = 50;

/**
 * The op's input, checked: `{ query, versionId?, graph?, only?, boost? }`. Answers the checked parts, or the sentence to say.
 * `only` is a list of `@name`s to narrow the workspaces asked; without it the person's own setting decides.
 */
export function searchInput(input) {
  const query = typeof input?.query === "string" ? input.query : "";
  if (query.trim() === "" || query.length > MAX_SEARCH_QUERY) return { error: `query is the words to search for, at most ${MAX_SEARCH_QUERY} characters` };
  const only = input.only === undefined || input.only === null ? null : input.only;
  if (only !== null && (!Array.isArray(only) || only.length > MAX_ONLY || !only.every((name) => typeof name === "string" && name.startsWith("@")))) {
    return { error: "only is a list of @names, such as [\"@ops\"]" };
  }
  const boost = input.boost === undefined || input.boost === null ? null : input.boost;
  if (boost !== null && (typeof boost !== "string" || !boost.startsWith("@") || boost.length > 100)) return { error: "boost is one @name, such as \"@ops\"" };
  return { query, only, boost };
}

/**
 * The draft's search config, checked. `null` when the draft holds no search steps (it then searches as main does);
 * otherwise the config, or the problems said as sentences (`searchConfigProblems`).
 */
export function draftSearchOf(graph) {
  const config = searchConfigFromDraft(graph);
  if (config === null) return { config: null };
  const problems = searchConfigProblems(config);
  return problems.length > 0 ? { error: problems.join("; ") } : { config };
}

/**
 * The steps a run logged, each as the Lab shows it: its step, its time, whether it held, and the notes it handed on
 * (`count`, which the runner takes from the whole output before the log cuts it: `notesHandedOn`, search's nodes).
 */
function stepsOf(rows) {
  return rows.map((row) => {
    return { node: row.node, ms: row.ms, ok: row.ok, ...(typeof row.count === "number" ? { notes: row.count } : {}) };
  });
}

/** One run's answer: the hits (key, title, meaningOnly), who answered, and each step. */
function answerOf(found, steps) {
  return {
    hits: found.hits.map(({ key, title, meaningOnly }) => ({ key, title: typeof title === "string" ? title : "", ...(meaningOnly ? { meaningOnly: true } : {}) })),
    searched: found.searched,
    steps,
  };
}

/**
 * The settings that differ from main, as `node.setting` names, per step. A draft's config is checked to name every
 * step and setting search reads, so a name missing on one side is a difference too.
 */
export function changedSettings(draft, main = SEARCH_CONFIG) {
  const out = [];
  const draftNodes = new Map(draft.nodes.map((n) => [n.id, n]));
  for (const mainNode of main.nodes) {
    const draftNode = draftNodes.get(mainNode.id);
    const mainSettings = mainNode.settings ?? {};
    const draftSettings = draftNode?.settings ?? {};
    const names = new Set([...Object.keys(mainSettings), ...Object.keys(draftSettings)]);
    for (const name of names) if (mainSettings[name] !== draftSettings[name]) out.push(`${mainNode.id}.${name}`);
  }
  return out;
}

/**
 * The try-out's answer for one person's store. Main and the draft run in parallel, both unrecorded: the store's search
 * timing reporter is taken off for the call so a try-out writes no timing point either. `config` is the draft's search
 * config (`draftSearchOf`), null when there is none to run.
 */
export async function searchAnswer({ store, scope, rules, overrides, query, only = null, boost = null, config = null }) {
  const mainSteps = [];
  const draftSteps = [];
  const logTo = (rows) => (row) => rows.push(row);
  // What a model that picked the leader read, or why none did: without it, a pick that never ran scores as one that changed nothing.
  let picked = null;
  const reportTiming = store.reportSearchTiming;
  store.reportSearchTiming = undefined;
  try {
    const [main, draft] = await Promise.all([
      findNotes(store, scope, rules, overrides, query, "", { only, boost, log: logTo(mainSteps) }),
      config === null ? null : findNotes(store, scope, rules, overrides, query, "", { only, boost, config, log: logTo(draftSteps), onPick: (judged) => (picked = judged) }),
    ]);
    return {
      query,
      main: answerOf(main, stepsOf(mainSteps)),
      draft: draft === null ? null : { ...answerOf(draft, stepsOf(draftSteps)), ...(picked ? { picked } : {}) },
      changed: config === null ? [] : changedSettings(config),
    };
  } finally {
    store.reportSearchTiming = reportTiming;
  }
}

/**
 * The draft a call names, checked: `config` (a search config) or `graph` (a Lab draft's graph, its search steps read by
 * `searchConfigFromDraft`). Neither is `{ config: null }`, main alone.
 */
export function draftOfInput(input) {
  if (input?.config !== undefined && input.config !== null) {
    if (typeof input.config !== "object") return { error: "config is a search config" };
    const problems = searchConfigProblems(input.config);
    return problems.length > 0 ? { error: problems.join("; ") } : { config: input.config };
  }
  if (input?.graph !== undefined && input.graph !== null) {
    if (typeof input.graph !== "object" || !Array.isArray(input.graph.nodes)) return { error: "graph is a Lab draft's graph: { nodes, edges }" };
    return draftSearchOf(input.graph);
  }
  return { config: null };
}

/**
 * Opens the caller's own grant as a store and session, as the MCP door opens it, then answers the try-out.
 * `token` is the caller's own grant, already admitted as a Tex developer's; `refused` answers a refusal.
 */
export async function searchForPerson({ env, controlPlane, token, origin, refused }, input) {
  const checked = searchInput(input);
  if (checked.error) return refused(400, checked.error);
  const draft = draftOfInput(input);
  if (draft.error) return refused(400, draft.error);

  // The caller's own grant's session, as at the MCP door: the test chats' `session { chat: "me" }` left with them
  // (2026-11-30), so the try-out searches what this grant reaches, never more.
  let session;
  try {
    session = await resolveSession(token, null, controlPlane);
  } catch (error) {
    // A session the control plane answered in a shape the gateway refuses is a refusal, as at the MCP door.
    if (error instanceof SessionRefusal) return refused(error.status, error.description);
    throw error;
  }
  const store = await storeForSession(session, env, controlPlane);
  const request = new Request(`${origin}/agent`, { method: "POST" });
  decorateRequestStore(store, { session, env, controlPlane, ctx: { waitUntil() {}, passThroughOnException() {} }, request, origin });
  const openOnce = onceEach((target) => storeForSession(target, env, controlPlane));
  attachContextOpener(store, session, { env, controlPlane, origin, openOnce, pinnedName: PINNED_CONTEXT_NAME });
  attachPinnedDoors(store, session, (sibling) => storeForSession(sibling, env, controlPlane), (o, sibling) => attachLinkCalls(o, sibling, controlPlane, env));
  // A try-out writes no timing point either: the store's own reporter is taken off for this request.
  store.reportSearchTiming = undefined;
  store.contexts = contextsFor(session);
  const privacy = await loadPrivacyState(store);
  // Fail closed, as a search does: nothing is answered without the person's access rules.
  if (privacy.error) return json({ error: "unavailable" }, 503);

  return json(await searchAnswer({ store, scope: session.scope, rules: privacy.rules, overrides: privacy.overrides, query: checked.query, only: checked.only, boost: checked.boost, config: draft.config }));
}
