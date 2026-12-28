/**
 * Random orders of moves, saves, trash and repairs through the real queue, control plane and object, each link judged by
 * the id of the note it was written for (SUPA-378). 400 orders, in four files so they run at once; `ORDERS=n SEED=n`
 * runs others. Pushes, erasing and the object emptying its log alone are in the object's own orders
 * (`apps/mcp/test/moveLinksOrders.helpers.mjs`).
 */

import { afterEach, expect, test, vi } from "vitest";
import { dirOf, parseLinks, relativePath } from "../../../mcp/src/links.js";
import { drainScheduled } from "../fixtures.helpers";
import type { movedWorld as openWorld } from "./movedLinks.helpers";

const ORDERS = Number(process.env.ORDERS ?? 400);
const SEED = Number(process.env.SEED ?? 1);
const GROUPS = 4;
const FOLDERS = ["a", "b", "a/s", "c"];
const NAMES = ["about.md", "k.md", "t.md"];
type World = Awaited<ReturnType<typeof openWorld>>;

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
/** Every order starts from the same notes, laid out before the first. */
const START = ["a/about.md", "a/k.md", "b/about.md", "b/t.md", "a/s/k.md", "c/t.md"];

async function order(w: World, run: number, tally: { links: number; leftAlone: number; gone: number }) {
  const root = `projects/o${run}`;
  const next = random(SEED * 7919 + run);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const trace: string[] = [];
  const live = (): string[] => w.raw.rows.filesUnder(`${root}/`).map((row: { path: string }) => row.path).filter((path: string) => path.endsWith(".md"));
  const taken = (path: string) => w.raw.rows.byPath(path) !== null || live().some((held) => under(held, path) || under(path, held));
  const targets = new Map<string, string[]>(live().map((path) => [w.idAt(path)!, []]));
  const edit = async (path: string, link?: string) => {
    let text = `${w.textOf(path)}.`;
    if (link !== undefined) {
      text += ` [x](${next() < 0.3 ? link : relativePath(dirOf(path), link).replace(/^(?!\.\.\/)/, "./")})`;
      targets.get(w.idAt(path)!)!.push(w.idAt(link)!);
    }
    await w.save(path, text);
    trace.push(`save ${path}${link === undefined ? "" : ` + link to ${link}`}`);
  };
  let last: [string, string] | null = null;
  const move = async (from: string, to: string) => {
    if (from === to || under(to, from) || under(from, to) || taken(to) || w.raw.rows.byPath(from) === null || !live().some((path) => under(path, from))) return;
    if (w.raw.rows.byPath(dirOf(to)) === null) return;
    await w.move(from, to);
    last = [from, to];
    trace.push(`move ${from} > ${to}`);
  };
  const trashed: [string, string][] = [];
  const step = async (inside = false) => {
    const notes = live();
    const roll = next();
    if (notes.length === 0) return;
    if (roll < 0.3) return await move(pick(notes), `${root}/${pick(FOLDERS)}/${pick(NAMES)}`);
    if (roll < 0.45) return await move(`${root}/${pick(FOLDERS)}`, `${root}/${pick(FOLDERS)}`);
    if (roll < 0.58) return last === null ? undefined : await move(last[1], last[0]);
    if (roll < 0.66) return await edit(pick(notes));
    if (roll < 0.82) return await edit(pick(notes), pick(notes));
    if (roll < 0.87) {
      const path = pick(notes);
      trashed.push([await w.trash(path), path]);
      trace.push(`trash ${path}`);
      return;
    }
    if (roll < 0.92 && trashed.length > 0) {
      const [from, to] = trashed.pop()!;
      if (taken(to) || w.raw.rows.byPath(dirOf(to)) === null) return;
      await w.restore(from, to);
      trace.push(`restore ${to}`);
      return;
    }
    // Everything queued so far, and sometimes a change lands inside the repair.
    trace.push("repair");
    // Inside another repair, waiting for every job would wait for the one that is waiting here.
    if (inside) return void (await w.repair());
    w.fail();
    if (next() < 0.6) {
      const at = pick(["ws.links.live", "ws.links.save", "ws.links.settle"]);
      w.onCall(async (op) => {
        if (op !== at) return;
        w.onCall(async () => {});
        trace.push(`inside ${op}`);
        await step(true);
      });
    }
    await w.repair();
    await drainScheduled(w.t);
    w.onCall(async () => {});
    w.fail("ws.links.waiting");
  };
  // What a move schedules waits until a step says so.
  w.fail("ws.links.waiting");
  for (const path of live()) await edit(path, pick(live()));
  for (let n = 0; n < 12; n += 1) await step();
  w.onCall(async () => {});
  w.fail();
  for (let pass = 0; pass < 8 && ((await w.queue()).length > 0 || pass === 0); pass += 1) {
    await w.repair();
    await drainScheduled(w.t);
  }
  // Every order's workspace has the same id, so a job left for later would reach the next order's.
  await w.t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
  });
  expect(await w.queue(), `order ${run}: the queue empties\n${trace.join("\n")}`).toEqual([]);
  for (const path of live()) {
    const marks = new Set(w.marks(path));
    const links = parseLinks(w.textOf(path)).map((link: { target: string }) => link.target);
    for (const [n, opened] of w.opens(path).entries()) {
      tally.links += 1;
      const meant = targets.get(w.idAt(path)!)![n]!;
      const at = w.pathOf(meant);
      if (marks.has(links[n]!)) tally.leftAlone += 1;
      else if (at === null || at.startsWith(".context/")) tally.gone += 1;
      else expect(opened, `order ${run}: [${links[n]}] in ${path} was written for ${at}\n${trace.join("\n")}`).toBe(meant);
    }
  }
}

export function orders(group: number, movedWorld: typeof openWorld) {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  test(`${ORDERS / GROUPS} random orders through the queue leave no link on another note (${group} of ${GROUPS})`, async () => {
    const quiet = [vi.spyOn(console, "log"), vi.spyOn(console, "warn")].map((spy) => spy.mockImplementation(() => {}));
    const runs: number[] = [];
    for (let run = group - 1; run < ORDERS; run += GROUPS) runs.push(run);
    const tally = { links: 0, leftAlone: 0, gone: 0 };
    // A workspace each: the test's control plane reads whole tables, so many orders in one slow each other down.
    for (const run of runs) {
      // The last order's gateway would answer for this one's bucket.
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      const w = await movedWorld(Object.fromEntries(START.map((path) => [`projects/o${run}/${path}`, "n"])));
      await order(w, run, tally);
    }
    quiet.forEach((spy) => spy.mockRestore());
    console.info(JSON.stringify(tally));
    expect(tally.links).toBeGreaterThan(runs.length);
    // Most links are followed: a repair that left everything alone would pass every check above.
    expect(tally.leftAlone).toBeLessThan(tally.links / 3);
  }, 600_000);
}
