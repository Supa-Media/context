// Random orders of moves, saves, pushes, trash, erasing and repairs over the real workspace object, each link judged by
// the id of the note it was written for (SUPA-378). 400 orders; `ORDERS=n SEED=n` runs others. The same through the
// control plane's queue: `apps/convex/__tests__/nodes/movedLinksOrders.helpers.ts`.
import assert from "node:assert/strict";
import test from "node:test";
import { world } from "./moveLinks.helpers.mjs";
import { relativePath, dirOf, parseLinks } from "../src/links.js";

const ORDERS = Number(process.env.ORDERS ?? 400);
const SEED = Number(process.env.SEED ?? 1);
const GROUPS = 4;
const FOLDERS = ["projects/a", "projects/b", "projects/a/s", "archive/projects/a", "archive/projects/b", "inbox"];
const NAMES = ["about.md", "k.md", "t.md"];

function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

async function order(seed, tally) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const w = await world({});
  const trace = [];
  const targets = new Map(); // note id → the id each of its links was written for, in order
  const live = () => w.raw.rows.filesUnder("").filter((row) => row.path.endsWith(".md") && !row.path.startsWith(".context/"));
  const ends = (path) => live().some((row) => under(row.path, path) || under(path, row.path));
  const linkTo = (place, path) => (next() < 0.3 ? path : relativePath(dirOf(place), path).replace(/^(?!\.\.\/)/, "./"));
  const add = async () => {
    const path = `${pick(FOLDERS)}/${pick(NAMES)}`;
    if (ends(path)) return;
    targets.set(await w.add(path, ""), []);
    trace.push(`new ${path}`);
  };
  const edit = async (path, link) => {
    const id = w.idAt(path);
    let text = `${w.textOf(id)}.`;
    if (link !== undefined) {
      text += ` [x](${linkTo(path, link)})`;
      targets.get(id).push(w.idAt(link));
    }
    await w.save(path, text);
    trace.push(`save ${path}${link === undefined ? "" : ` + link to ${link}: ${text}`}`);
  };
  const move = async (from, to) => {
    if (from === to || under(to, from) || under(from, to) || !ends(from) || ends(to) || !live().some((row) => under(row.path, from))) return;
    if (w.raw.rows.byPath(from) === null || w.raw.rows.byPath(to) !== null) return;
    if (next() < 0.7) await w.move(from, to);
    else {
      // The app's: marked first, heard after, and sometimes a link is written in between.
      await w.call("ws.mark.open", { token: "a-token-of-a-move" });
      if (next() < 0.5) await edit(pick(live()).path, pick(live()).path);
      await w.push([[from, to]], { close: ["a-token-of-a-move"] });
    }
    last = [from, to];
    trace.push(`move ${from} > ${to}`);
  };
  let last = null;
  let trashed = [];
  const step = async () => {
    const roll = next();
    const notes = live();
    if (notes.length === 0 || roll < 0.08) return await add();
    if (roll < 0.28) return await move(pick(notes).path, `${pick(FOLDERS)}/${pick(NAMES)}`);
    if (roll < 0.46) return await move(pick(FOLDERS.slice(0, 5)), pick(FOLDERS.slice(0, 5)));
    if (roll < 0.56) return last === null ? undefined : await move(last[1], last[0]);
    if (roll < 0.64) return await edit(pick(notes).path);
    if (roll < 0.76) return await edit(pick(notes).path, pick(notes).path);
    if (roll < 0.81) {
      const { path } = pick(notes);
      trashed.push([await w.trash(path), path]);
      trace.push(`trash ${path}`);
      return;
    }
    if (roll < 0.87 && trashed.length > 0) {
      const [from, to] = trashed.pop();
      if (ends(to) || w.raw.rows.byPath(to) !== null || w.raw.rows.byPath(dirOf(to)) === null) return trashed.push([from, to]);
      if (next() < 0.3) {
        await w.erase(from);
        trace.push(`erase ${from}`);
      } else {
        await w.restore(from, to);
        trace.push(`restore ${to}`);
      }
      return;
    }
    if (roll < 0.89) {
      await w.client.links.expire();
      w.raw.moveLinks.run();
      trace.push("empty alone");
      return;
    }
    // A repair, and sometimes something lands between what it reads and what it saves.
    trace.push("repair");
    await w.repair({ pages: 1, between: async () => void (next() < 0.25 && (await step())) });
  };
  for (let n = 0; n < 5; n += 1) await add();
  for (const { path } of live()) for (let n = 0; n < 2; n += 1) await edit(path, pick(live()).path);
  for (let n = 0; n < 14; n += 1) await step();
  const done = await w.repair();
  assert.deepEqual(done, { done: true }, `seed ${seed}: the repairs finish`);
  assert.equal(w.stats().rows, 0);
  for (const { path } of live()) {
    const id = w.idAt(path);
    const marks = new Set(w.marks(path));
    const links = parseLinks(w.textOf(id)).map((link) => link.target);
    for (const [n, opened] of w.opens(path).entries()) {
      tally.links += 1;
      const meant = targets.get(id)[n];
      const at = w.pathOf(meant);
      if (marks.has(links[n])) tally.leftAlone += 1;
      // While its note is in the trash or gone, a link keeps its text, as before this.
      else if (at === null || at.startsWith(".context/")) tally.gone += 1;
      else assert.equal(opened, meant, `seed ${seed}: [${links[n]}] in ${path} was written for ${at}\n${trace.join("\n")}`);
    }
  }
}

/** One group of the orders, a file each (`moveLinksOrders1.test.mjs`...), so they run at the same time. */
export function orders(group) {
  test(`${ORDERS / GROUPS} random orders leave no link on another note (${group} of ${GROUPS})`, async (t) => {
    const log = console.log;
    console.log = () => {};
    const tally = { links: 0, leftAlone: 0, gone: 0 };
    try {
      for (let run = group - 1; run < ORDERS; run += GROUPS) await order(SEED * 7919 + run, tally);
    } finally {
      console.log = log;
    }
    t.diagnostic(JSON.stringify(tally));
    assert.ok(tally.links > ORDERS / GROUPS, "the orders wrote links");
  });
}
