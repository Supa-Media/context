/**
 * `rerank` (ranks): the first notes of the finished list, the fused one or the one workspace's, read beside the query by
 * a cross-encoder (`../rerank.js`), each by its path, title, opening from its own workspace's store and snippet. One
 * call to each workspace shown and one to the model. Past `rerankWait` ms the list goes on as it was, so a
 * slow model never costs a search its answer.
 *
 * With `judgeModel` above 0 (0 on main) a language model then picks the leader among the first `judgeTop` of that list
 * (`../topPick.js`), within `judgeWait` ms of its own.
 */
import { canSee } from "../../privacy/engine.js";
import { phaseSpent } from "../../mcp/phase.js";
import { readOpenings, rerankNotes } from "../rerank.js";
import { pickTop } from "../topPick.js";
import { bareName, carry } from "./carry.js";

/**
 * What `work` answers, or `late()` once `wait` ms have passed (null: however long it takes). `work` is handed a function
 * that says whether it is already too late, so it can stop before a model call for an answer already given.
 */
async function within(wait, work, late) {
  let timer;
  let gaveUp = false;
  const working = work(() => gaveUp);
  if (wait === null) return working;
  const tooLate = new Promise((resolve) => {
    timer = setTimeout(() => {
      gaveUp = true;
      resolve(late());
    }, wait);
  });
  try {
    return await Promise.race([working, tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

export async function rerankStep(input, io) {
  const { rerankTop, rerankWeight, rerankChars, leadChars, rerankWait, judgeModel, judgeTop, judgeWait } = io.node.settings;
  const { store, opened } = io.ctx;
  // The gateway's Workers AI binding, the same for every workspace.
  const ai = store?.ai ?? [...opened.values()].map((handles) => handles.store?.ai).find(Boolean) ?? null;
  const ws = input.answer ? null : input.workspaces[0];
  // The merge's list, and the notes that came just after it (`spare`): one the model is much surer of climbs onto it.
  const shown = input.answer?.hits.length;
  const hits = input.answer ? [...input.answer.hits, ...(input.answer.spare ?? [])] : ws?.found.hits ?? [];
  const same = input.answer ? { answer: input.answer } : carry(input, input.workspaces);
  // A busy word search returns an error. Do not fetch openings for an unusable answer.
  if (input.answer?.busy === true || ws?.found.busy === true) return same;
  const wanted = typeof input.boost === "string" && input.boost.trim() !== "" ? bareName(input.boost) : null;
  const notes = hits.map((hit) => {
    // Where the note lives is what the merge says (`from`), never read off the key: a folder of the person's own may be
    // named `@ops`, and reading its notes from the workspace @ops would open notes they may not see.
    const { name, path } = hit.from ?? { name: ws?.name, path: hit.key };
    return { hit, name, path, side: wanted !== null && typeof name === "string" && bareName(name) === wanted };
  });
  const read = async (tooLate) => {
    // No model to read them, no openings read: each is a call to the workspace's object.
    if (!ai) return { reranked: { skipped: "no model here" } };
    const head = notes.slice(0, rerankTop);
    await Promise.all(
      [...new Set(head.map((note) => note.name))].map(async (name) => {
        const mine = head.filter((note) => note.name === name);
        const handles = opened.get(name);
        if (!handles) return;
        const seen = mine.filter((note) => canSee(note.path, handles.scope, handles.rules, handles.overrides));
        const openings = await readOpenings(handles.store, seen.map((note) => note.path), leadChars);
        for (const note of mine) note.opening = openings.get(note.path) ?? "";
      }),
    );
    // The search has answered without it: no model call for an answer already given.
    if (tooLate()) return { reranked: { skipped: "too late" } };
    return rerankNotes(ai, input.query, notes, { rerankTop, rerankWeight, rerankChars });
  };
  // A bench asks many questions at once of objects that answer one call at a time, so its clock says nothing of a
  // person's wait: there the list is always read, or a score would move with the load (`requestStore.js`).
  const waitOf = (ms) => (store?.waitsForRerank === true ? null : ms);
  const started = Date.now();
  const got = await within(
    waitOf(rerankWait),
    (tooLate) => read(tooLate).catch(() => ({ reranked: { skipped: "the notes could not be read" } })),
    () => ({ reranked: { skipped: `still reading after ${rerankWait} ms` } }),
  );
  // Counted apart from the step's own time, so production shows how often a list went out unread though it could be.
  if (got.reranked.skipped && ai && notes.length > 1) phaseSpent(store, "search_rerank_skipped", Date.now() - started);
  if (judgeModel > 0 && got.reranked.skipped) io.ctx.onPick?.({ skipped: `the list was not reread: ${got.reranked.skipped}` });
  if (!got.hits || got.reranked.skipped) return { ...same, log: { reranked: got.reranked } };
  let ranked = got.hits;
  let judged = null;
  if (judgeModel > 0) {
    const noteOf = new Map(notes.map((note) => [note.hit, note]));
    const list = ranked.map((hit) => noteOf.get(hit));
    const askedAt = Date.now();
    const picked = await within(
      waitOf(judgeWait),
      (tooLate) => pickTop({ ai, env: store?.env }, input.query, list, { judgeModel, judgeTop }, { tooLate }),
      () => ({ notes: list, judged: { skipped: `still picking after ${judgeWait} ms` } }),
    );
    ranked = picked.notes.map(({ hit }) => hit);
    judged = picked.judged;
    io.ctx.onPick?.(judged);
    phaseSpent(store, judged.skipped ? "search_top_pick_skipped" : "search_top_pick", Date.now() - askedAt);
  }
  const log = { reranked: got.reranked, ...(judged ? { judged } : {}) };
  if (input.answer) return { answer: { ...input.answer, hits: ranked.slice(0, shown) }, log };
  return carry(input, [{ ...ws, found: { ...ws.found, hits: ranked } }], { log });
}
